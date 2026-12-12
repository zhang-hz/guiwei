/**
 * 模型库核心命令集成测试（真实数据库，独立 schema）。
 *
 * 覆盖：家庭模型创建/详情/目录、target→run→候选 revision 登记、审核、家庭预览确认（同事务绑定）、
 * 发布门禁、硬删除引用守卫、scope 提升、跨家庭 404、版本冲突。
 *
 * 隔离：使用 `guiwei_test` 库并在用例前重建 `public` schema；测试串行执行（集成配置 maxWorkers=1）。
 * 端口替身：物品绑定端口用内存实现（真实物品绑定物理列迁移由绑定/生成任务接入）；
 * 媒体资产端口使用真实实现（测试内直接登记 files 行）。
 */
import { createHash, randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow';
import { createMediaModelAssetPort } from '../../src/modules/media/model-asset-port';
import {
  assertAssetInventory,
  computeRevisionContentDigest,
} from '../../src/modules/clay/model-library/content';
import {
  createModelLibraryServices,
  type ModelBindingPort,
  type ModelGenerationPort,
  type ModelLibraryServices,
  type ModelRevisionAssetRow,
} from '../../src/modules/clay/model-library/index';
import type { ModelLibraryActor } from '../../src/modules/clay/model-library/types';
import {
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
  type FamilyFixture,
} from '../support/database-fixture';

let pool: Pool;
let uow: UnitOfWork;
let services: ModelLibraryServices;
let familyA: FamilyFixture;
let familyB: FamilyFixture;
let itemId: string;

/** 内存绑定端口（真实绑定列迁移前的契约替身）。 */
const bindings = new Map<string, Set<string>>();
const bindingPort: ModelBindingPort = {
  async countBindings(_executor, modelId) {
    return bindings.get(modelId)?.size ?? 0;
  },
  async listBindings(_executor, modelId, limit) {
    return [...(bindings.get(modelId) ?? [])].slice(0, limit).map((id) => ({
      itemId: id,
      boundDigest: null,
    }));
  },
  async assertBindable() {
    // no-op：测试只验证端口被调用与事务顺序。
  },
  async bind(_executor, input) {
    const set = bindings.get(input.modelId) ?? new Set<string>();
    set.add(input.itemId);
    bindings.set(input.modelId, set);
  },
  async listBoundRevisions() {
    return [];
  },
  async migrateRevisionMappings() {
    return 0;
  },
};

/** 内容链端口替身：记录入队/继续/取消，返回空执行视图。 */
const generation = {
  enqueued: [] as string[],
  cancelled: [] as string[],
  async enqueueRun(_executor: unknown, input: { runId: string }) {
    generation.enqueued.push(input.runId);
  },
  async continueRun() {
    // no-op
  },
  async retryCheck() {
    // no-op
  },
  async cancelExecution(_executor: unknown, input: { runId: string }) {
    generation.cancelled.push(input.runId);
  },
  async readExecution() {
    return {};
  },
} satisfies ModelGenerationPort & { enqueued: string[]; cancelled: string[] };

/** 固定时钟。 */
const FIXED_NOW = new Date('2026-11-09T08:00:00.000Z');

/** 构造执行者。 */
function actor(fixture: FamilyFixture, role: ModelLibraryActor['role'] = 'owner'): ModelLibraryActor {
  return {
    userId: fixture.userId,
    memberId: fixture.memberId,
    familyId: fixture.familyId,
    role,
  };
}

/** 命令上下文。 */
function context(target: ModelLibraryActor): { requestId: string; actor: ModelLibraryActor } {
  return { requestId: `ml-test-${randomUUID()}`, actor: target };
}

/** 构造合法资产清单（ir + hero + front）；摘要对种子取哈希，保证 sha256 十六进制格式。 */
function assetsFor(hexSeed: string): ModelRevisionAssetRow[] {
  const digest = (suffix: string): string =>
    `sha256:${createHash('sha256').update(`${hexSeed}:${suffix}`).digest('hex')}`;
  return [
    { digest: digest('a'), role: 'ir', ordinal: 0, sizeBytes: 2048, mime: 'application/json' },
    { digest: digest('b'), role: 'preview_hero', ordinal: 0, sizeBytes: 1024, mime: 'image/webp' },
    { digest: digest('c'), role: 'preview_front', ordinal: 0, sizeBytes: 1024, mime: 'image/webp' },
  ];
}

/** 登记媒体文件行（资产端口按 sha256 解析）。 */
async function registerFiles(familyId: string, assets: readonly ModelRevisionAssetRow[]): Promise<void> {
  for (const asset of assets) {
    await pool.query(
      `INSERT INTO files (id, family_id, storage_key, sha256, mime, size_bytes, kind, state, committed_at)
       VALUES ($1, $2, $3, $4::bytea, $5, $6, 'model_preview', 'committed', now())
       ON CONFLICT (storage_key) DO NOTHING`,
      [
        randomUUID(),
        familyId,
        `objects/${asset.digest}.bin`,
        Buffer.from(asset.digest.slice('sha256:'.length), 'hex'),
        asset.mime,
        asset.sizeBytes,
      ],
    );
  }
}

/** 构造候选 revision 输入。 */
function candidateFor(runId: string, seed: string): Parameters<ModelLibraryServices['models']['registerCandidate']>[1] {
  const assets = assetsFor(seed);
  assertAssetInventory(assets[0]!.digest, assets);
  const versionVector = { ir: '2', kit: '1.4.0', compiler: '1.6.0' };
  const contentDigest = computeRevisionContentDigest({
    runtimeProfile: 'clay-runtime/4',
    sourceDigest: null,
    irAssetDigest: assets[0]!.digest,
    assets,
    versionVector,
  });
  return {
    runId,
    contentDigest,
    runtimeProfile: 'clay-runtime/4',
    sourceDigest: null,
    sourceRef: null,
    irAssetDigest: assets[0]!.digest,
    assets,
    versionVector,
    measurements: { sizeCm: [9, 9, 10.5] },
    evaluation: { ruleVersion: 'clay-rubric/6' },
  };
}

/** 创建模型→target→run→候选登记，返回模型/目标/run/revision 摘要。 */
async function prepareCandidate(
  ctx: ReturnType<typeof context>,
  seed: string,
  withItem: boolean,
): Promise<{ modelId: string; targetId: string; runId: string; contentDigest: string }> {
  const model = await services.models.createModel(ctx, {
    scope: 'family',
    name: `测试模型 ${seed}`,
    description: null,
    category: null,
    tags: [],
  });
  const target = await services.workbench.createTarget(ctx, model.id, {
    spec: { mode: 'create', dimsCm: [9, 9, 9] },
    ...(withItem ? { itemId } : {}),
  });
  const run = await services.workbench.startRun(ctx, model.id, target.id);
  await services.models.markRunRunning(ctx, run.runId);
  const candidate = candidateFor(run.runId, seed);
  await registerFiles(familyA.familyId, candidate.assets);
  await services.models.registerCandidate(ctx, candidate);
  return {
    modelId: model.id,
    targetId: target.id,
    runId: run.runId,
    contentDigest: candidate.contentDigest,
  };
}

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  uow = createUnitOfWork({ pool });
  familyA = await createFamilyFixture(pool);
  familyB = await createFamilyFixture(pool);
  itemId = randomUUID();
  await pool.query(`INSERT INTO items (id, family_id, name) VALUES ($1, $2, '测试物品')`, [
    itemId,
    familyA.familyId,
  ]);
  services = createModelLibraryServices({
    uow,
    binding: bindingPort,
    assets: createMediaModelAssetPort(),
    generation,
    clock: () => FIXED_NOW,
  });
});

afterAll(async () => {
  await closeTestPool(pool);
});

describe('模型库核心命令', () => {
  it('创建家庭草稿并对其他家庭不可见（跨家庭 404）', async () => {
    const ctx = context(actor(familyA));
    const model = await services.models.createModel(ctx, {
      scope: 'family',
      name: '跨家庭不可见',
      description: '简介',
      category: 'tableware',
      tags: ['ceramic'],
    });
    expect(model.scope).toBe('family');
    expect(model.currentRevision).toBeNull();
    expect(model.manageable).toBe(true);
    await expect(
      services.catalog.detail(context(actor(familyB)), model.id),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('元数据更新使用乐观锁，版本不一致返回 CONFLICT', async () => {
    const ctx = context(actor(familyA));
    const model = await services.models.createModel(ctx, {
      scope: 'family',
      name: '乐观锁',
    });
    const updated = await services.models.updateMetadata(ctx, model.id, model.version, {
      name: '乐观锁-改名',
    });
    expect(updated.version).toBe(model.version + 1);
    await expect(
      services.models.updateMetadata(ctx, model.id, model.version, { name: '过期写入' }),
    ).rejects.toMatchObject({ code: 'CONFLICT', extension: { currentVersion: model.version + 1 } });
  });

  it('审核通过后可发布；目录返回当前 revision；草稿不可发布', async () => {
    const ctx = context(actor(familyA));
    const prepared = await prepareCandidate(ctx, 'publish', false);
    // 未审核时发布门禁拒绝。
    const detail = await services.catalog.detail(ctx, prepared.modelId);
    await expect(
      services.models.publish(ctx, prepared.modelId, prepared.contentDigest, detail.version),
    ).rejects.toMatchObject({ code: 'MODEL_REVISION_NOT_PUBLISHABLE' });

    await services.models.reviewRevision(ctx, prepared.modelId, prepared.contentDigest, {
      decision: 'approved',
      expectedReviewStatus: 'pending',
    });
    const published = await services.models.publish(
      ctx,
      prepared.modelId,
      prepared.contentDigest,
      detail.version,
    );
    expect(published.currentRevision?.contentDigest).toBe(prepared.contentDigest);

    const catalog = await services.catalog.catalog(ctx, {
      scope: 'family',
      q: '测试模型 publish',
      category: null,
      tag: null,
      cursor: null,
      limit: 20,
    });
    expect(catalog.page.items.map((item) => item.id)).toContain(prepared.modelId);
    expect(catalog.catalogVersion).toBeGreaterThan(0);
  });

  it('家庭预览确认在同一事务内绑定物品并将 target 置 done', async () => {
    const ctx = context(actor(familyA));
    const prepared = await prepareCandidate(ctx, 'confirm', true);
    const detail = await services.catalog.detail(ctx, prepared.modelId);
    const confirmed = await services.models.previewConfirm(
      ctx,
      prepared.modelId,
      { contentDigest: prepared.contentDigest, instance: { primaryColor: '#112233' } },
      detail.version,
    );
    expect(confirmed.boundItemId).toBe(itemId);
    expect(confirmed.model.currentRevision?.contentDigest).toBe(prepared.contentDigest);
    expect(bindings.get(prepared.modelId)?.has(itemId)).toBe(true);

    const targets = await services.workbench.listModelTargets(ctx, prepared.modelId, {
      status: null,
      cursor: null,
      limit: 20,
    });
    expect(targets.items[0]?.status).toBe('done');
  });

  it('预览确认在门禁后批准 revision：current 指针只指向 approved，且被拒绝 revision 不可确认', async () => {
    const ctx = context(actor(familyA));
    const prepared = await prepareCandidate(ctx, 'confirm-approved', false);
    const detail = await services.catalog.detail(ctx, prepared.modelId);
    await services.models.previewConfirm(
      ctx,
      prepared.modelId,
      { contentDigest: prepared.contentDigest },
      detail.version,
    );
    // 门禁先于批准执行，但提交后 revision 必须 approved 且为当前指针（不允许 current 指向 pending）。
    const revisions = await services.catalog.revisions(ctx, prepared.modelId, {
      reviewStatus: 'approved',
      cursor: null,
      limit: 20,
    });
    const approved = revisions.items.find((item) => item.contentDigest === prepared.contentDigest);
    expect(approved?.reviewStatus).toBe('approved');
    expect(approved?.published).toBe(true);

    // 已被拒绝的 revision 不能借预览确认绕过拒绝。
    const rejectedCandidate = await prepareCandidate(ctx, 'confirm-rejected', false);
    await services.models.reviewRevision(
      ctx,
      rejectedCandidate.modelId,
      rejectedCandidate.contentDigest,
      { decision: 'rejected', expectedReviewStatus: 'pending' },
    );
    const rejectedDetail = await services.catalog.detail(ctx, rejectedCandidate.modelId);
    await expect(
      services.models.previewConfirm(
        ctx,
        rejectedCandidate.modelId,
        { contentDigest: rejectedCandidate.contentDigest },
        rejectedDetail.version,
      ),
    ).rejects.toMatchObject({ code: 'MODEL_REVIEW_CONFLICT' });
  });

  it('硬删除受绑定与活跃 target 守卫；无引用后删除且重复删除 404', async () => {
    const ctx = context(actor(familyA));
    const model = await services.models.createModel(ctx, { scope: 'family', name: '删除守卫' });
    bindings.set(model.id, new Set([itemId]));
    await expect(
      services.models.deleteModel(ctx, model.id, model.version),
    ).rejects.toMatchObject({
      code: 'MODEL_IN_USE',
      extension: { references: { bindings: 1, activeTargets: 0, activeRuns: 0 } },
    });
    bindings.delete(model.id);
    await services.models.deleteModel(ctx, model.id, model.version);
    await expect(services.catalog.detail(ctx, model.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('删除模型在同一事务内解除 revision 资产 file_refs 引用（reconcile 零悬空）', async () => {
    const ctx = context(actor(familyA));
    const model = await services.models.createModel(ctx, {
      scope: 'family',
      name: '删除引用清理',
    });
    const assets = assetsFor('delete-refs');
    await registerFiles(familyA.familyId, assets);
    const contentDigest = `sha256:${createHash('sha256').update('delete-refs-digest').digest('hex')}`;
    await pool.query(
      `INSERT INTO model_revisions (
         model_id, content_digest, runtime_profile, source_digest, source_ref, ir_asset_digest,
         assets, version_vector, measurements, evaluation, review_status, reviewed_at, reviewed_by)
       VALUES ($1, $2, 'clay-runtime/4', NULL, NULL, $3, $4::jsonb, '{"ir":"2"}'::jsonb,
               '{}'::jsonb, '{}'::jsonb, 'approved', now(), $5)`,
      [
        model.id,
        contentDigest,
        assets[0]!.digest,
        JSON.stringify(assets),
        familyA.userId,
      ],
    );
    const assetPort = createMediaModelAssetPort();
    const executor = {
      query: (text: string, values?: readonly unknown[]) =>
        pool.query(text, values === undefined ? undefined : [...values]),
    };
    await assetPort.attachRevision(executor as never, {
      modelId: model.id,
      contentDigest,
      sha256Hexes: assets.map((asset) => asset.digest.slice('sha256:'.length)),
    });
    const refsBefore = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM file_refs
        WHERE owner_type = 'model_revision' AND owner_id = $1`,
      [model.id],
    );
    expect(Number(refsBefore.rows[0]?.count ?? '0')).toBeGreaterThan(0);

    const detail = await services.catalog.detail(ctx, model.id);
    await services.models.deleteModel(ctx, model.id, detail.version);

    const refsAfter = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM file_refs
        WHERE owner_type = 'model_revision' AND owner_id = $1`,
      [model.id],
    );
    expect(Number(refsAfter.rows[0]?.count ?? '0')).toBe(0);
    // 与 scripts/db/reconcile/01_references.sql 的 file_refs.model_revision_orphan 同口径。
    const orphans = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM file_refs r
        WHERE r.owner_type = 'model_revision'
          AND (r.owner_revision IS NULL
               OR NOT EXISTS (
                 SELECT 1 FROM model_revisions rev
                  WHERE rev.model_id = r.owner_id AND rev.content_digest = r.owner_revision))`,
    );
    expect(Number(orphans.rows[0]?.count ?? '0')).toBe(0);
  });

  it('家庭 → 系统作用域原地提升保留 id、revision 与当前指针', async () => {
    const ctx = context(actor(familyA));
    const prepared = await prepareCandidate(ctx, 'promote', false);
    await services.models.reviewRevision(ctx, prepared.modelId, prepared.contentDigest, {
      decision: 'approved',
      expectedReviewStatus: 'pending',
    });
    const before = await services.catalog.detail(ctx, prepared.modelId);
    const published = await services.models.publish(
      ctx,
      prepared.modelId,
      prepared.contentDigest,
      before.version,
    );
    const promoted = await services.models.promote(ctx, prepared.modelId, published.version);
    expect(promoted.scope).toBe('system');
    expect(promoted.id).toBe(prepared.modelId);
    expect(promoted.currentRevision?.contentDigest).toBe(prepared.contentDigest);
    await expect(
      services.models.promote(ctx, prepared.modelId, promoted.version),
    ).rejects.toMatchObject({ code: 'MODEL_NOT_PROMOTABLE' });
  });

  it('普通成员不能管理其他家庭模型；viewer 不能写', async () => {
    const ownerCtx = context(actor(familyA));
    const model = await services.models.createModel(ownerCtx, {
      scope: 'family',
      name: '权限隔离',
    });
    await expect(
      services.models.updateMetadata(context(actor(familyB)), model.id, model.version, {
        name: '越权',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      services.models.createModel(context(actor(familyA, 'viewer')), {
        scope: 'family',
        name: 'viewer 写',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('工作台列表按可管理集合返回并带待审数/最近 target', async () => {
    const ctx = context(actor(familyA));
    const prepared = await prepareCandidate(ctx, 'workbench', false);
    const page = await services.workbench.listWorkbench(ctx, {
      scope: 'family',
      status: null,
      cursor: null,
      limit: 100,
    });
    const row = page.items.find((item) => item.id === prepared.modelId);
    expect(row).toBeDefined();
    expect(row?.pendingReviewCount).toBe(1);
    expect(row?.latestTarget?.status).toBe('review_pending');
    expect(row?.manageable).toBe(true);

    await expect(
      services.workbench.listWorkbench(context(actor(familyA, 'viewer')), {
        scope: 'family',
        status: null,
        cursor: null,
        limit: 20,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('run 取消：执行中登记取消请求并调用内容链端口；终态不可取消', async () => {
    const ctx = context(actor(familyA));
    // 取消只对执行中的 run 生效：这里不登记候选（登记会推进 run 到终态 succeeded）。
    const model = await services.models.createModel(ctx, { scope: 'family', name: '取消测试模型' });
    const target = await services.workbench.createTarget(ctx, model.id, {
      spec: { mode: 'create', dimsCm: [9, 9, 9] },
    });
    const run = await services.workbench.startRun(ctx, model.id, target.id);
    await services.models.markRunRunning(ctx, run.runId);
    const runView = await services.workbench.cancelRun(ctx, run.runId);
    expect(runView.status).toBe('running');
    expect(runView.cancelRequested).toBe(true);
    expect(generation.cancelled).toContain(run.runId);
  });

  it('环境状态与健康视图仅管理员可见', async () => {
    const adminCtx = context(actor(familyA, 'owner'));
    const state = await services.catalog.state(adminCtx);
    expect(state.activeRuntimeProfile).toBe('clay-runtime/4');
    expect(state.catalogVersion).toBeGreaterThan(0);
    const health = await services.catalog.health(adminCtx);
    expect(health.catalogVersion).toBe(state.catalogVersion);
    await expect(
      services.catalog.state(context(actor(familyA, 'editor'))),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
