/**
 * 物品模型绑定/读取集成测试（真实数据库，独立 schema）。
 *
 * 覆盖：新摘要绑定写入（旧列过渡清零）、旧序号绑定经迁移桥读取、精确 revision 解析
 * （manifest/资产/测量）、可见性与 current 规则校验、RuntimeProfile/资产不可用不回退、
 * 解绑（保留物品与覆盖）、绑定计数守卫联动、批次详情的逐项 target。
 *
 * 隔离：使用 `guiwei_test` 库并在用例前重建 `public` schema；测试串行执行。
 * 不执行测试（由 test owner 经 `ops test` 串行运行）。
 */
import { createHash, randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow';
import { createItemModelBindingPort } from '../../src/modules/items/model-binding-port';
import { bindItemModel, clearItemModelBinding } from '../../src/modules/items/item-model-binding';
import { resolveLegacyBindingDigest } from '../../src/modules/clay/model-library/binding-read';
import {
  resolveItemModel,
  resolveItemModelForRow,
} from '../../src/modules/items/item-model-resolution';
import { createMediaModelAssetPort } from '../../src/modules/media/model-asset-port';
import { createModelLibraryServices } from '../../src/modules/clay/model-library/index';
import type { SqlExecutor } from '../../src/db/query';
import {
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
  type FamilyFixture,
} from '../support/database-fixture';

let pool: Pool;
let uow: UnitOfWork;
let familyA: FamilyFixture;
let familyB: FamilyFixture;

/** 固定时钟（绑定写使用 now()，读取不受影响）。 */
const requestId = 'item-model-binding-test';

/** 构造合法 `sha256:` 摘要（对种子取哈希，保证输出为 64 位小写十六进制）。 */
function digest(seed: string): string {
  return `sha256:${createHash('sha256').update(seed).digest('hex')}`;
}

/** 资产清单（ir + hero + front）。 */
function assetsOf(seed: string): Array<{
  digest: string;
  role: string;
  ordinal: number;
  sizeBytes: number;
  mime: string;
}> {
  return [
    { digest: digest(`${seed}a`), role: 'ir', ordinal: 0, sizeBytes: 2048, mime: 'application/json' },
    { digest: digest(`${seed}b`), role: 'preview_hero', ordinal: 0, sizeBytes: 1024, mime: 'image/webp' },
    { digest: digest(`${seed}c`), role: 'preview_front', ordinal: 0, sizeBytes: 1024, mime: 'image/webp' },
  ];
}

/** 登记媒体文件行（资产可用性判定按 sha256 解析 committed 文件）。 */
async function registerFiles(assets: readonly { digest: string; sizeBytes: number; mime: string }[]): Promise<void> {
  for (const asset of assets) {
    await pool.query(
      `INSERT INTO files (id, family_id, storage_key, sha256, mime, size_bytes, kind, state, committed_at)
       VALUES ($1, $2, $3, $4::bytea, $5, $6, 'model_preview', 'committed', now())
       ON CONFLICT (storage_key) DO NOTHING`,
      [
        randomUUID(),
        familyA.familyId,
        `objects/${asset.digest}.bin`,
        Buffer.from(asset.digest.slice('sha256:'.length), 'hex'),
        asset.mime,
        asset.sizeBytes,
      ],
    );
  }
}

/** 插入模型 + revision；`current=true` 时设置当前发布指针。 */
async function seedModel(input: {
  seed: string;
  familyId: string | null;
  current: boolean;
  runtimeProfile?: string;
  withIrFile?: boolean;
}): Promise<{ modelId: string; contentDigest: string; assets: ReturnType<typeof assetsOf> }> {
  const modelId = randomUUID();
  const contentDigest = digest(`${input.seed}d`);
  const assets = assetsOf(input.seed);
  const runtimeProfile = input.runtimeProfile ?? 'clay-runtime/4';
  await pool.query(
    `INSERT INTO models (id, scope, family_id, name, version, created_by)
     VALUES ($1, $2, $3, $4, 1, $5)`,
    [modelId, input.familyId === null ? 'system' : 'family', input.familyId, `测试模型 ${input.seed}`, familyA.userId],
  );
  await pool.query(
    `INSERT INTO model_revisions (
       model_id, content_digest, runtime_profile, source_digest, source_ref, ir_asset_digest,
       assets, version_vector, measurements, evaluation, review_status, reviewed_at, reviewed_by)
     VALUES ($1,$2,$3,NULL,NULL,$4,$5::jsonb,$6::jsonb,$7::jsonb,'{}'::jsonb,'approved',now(),$8)`,
    [
      modelId,
      contentDigest,
      runtimeProfile,
      assets[0]!.digest,
      JSON.stringify(assets),
      JSON.stringify({ ir: '2', kit: '1.4.0' }),
      JSON.stringify({ sizeCm: [9, 9, 10.5], triangles: 4200, nodes: 40, parts: 8 }),
      familyA.userId,
    ],
  );
  await registerFiles(input.withIrFile === false ? assets.slice(1) : assets);
  if (input.current) {
    await pool.query(
      `UPDATE models SET current_revision_digest = $2, published_at = now(), published_by = $3 WHERE id = $1`,
      [modelId, contentDigest, familyA.userId],
    );
  }
  return { modelId, contentDigest, assets };
}

/** 插入未绑定物品。 */
async function seedItem(): Promise<string> {
  const itemId = randomUUID();
  await pool.query(`INSERT INTO items (id, family_id, name) VALUES ($1, $2, '绑定测试物品')`, [
    itemId,
    familyA.familyId,
  ]);
  return itemId;
}

/** 读取物品绑定列。 */
async function readBinding(itemId: string): Promise<{
  model_id: string | null;
  model_revision: number | null;
  model_revision_digest: string | null;
  model_override: Record<string, unknown>;
  version: number;
}> {
  const result = await pool.query<{
    model_id: string | null;
    model_revision: number | null;
    model_revision_digest: string | null;
    model_override: Record<string, unknown>;
    version: number;
  }>(
    `SELECT model_id, model_revision, model_revision_digest, model_override, version
       FROM items WHERE id = $1`,
    [itemId],
  );
  return result.rows[0]!;
}

/** 家庭作用域（owner）。 */
function scopeOf(fixture: FamilyFixture): {
  familyId: string;
  userId: string;
  memberId: string;
  role: 'owner';
} {
  return {
    familyId: fixture.familyId,
    userId: fixture.userId,
    memberId: fixture.memberId,
    role: 'owner',
  };
}

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  uow = createUnitOfWork({ pool });
  familyA = await createFamilyFixture(pool);
  familyB = await createFamilyFixture(pool);
});

afterAll(async () => {
  await closeTestPool(pool);
});

describe('物品模型绑定写入', () => {
  it('新摘要绑定：写 digest、旧序号过渡清零、覆盖参数落库、版本推进', async () => {
    const model = await seedModel({ seed: 'bind1', familyId: familyA.familyId, current: true });
    const itemId = await seedItem();
    const scope = scopeOf(familyA);
    await uow.run(
      { familyId: scope.familyId, userId: scope.userId, memberId: scope.memberId, role: 'owner' },
      { requestId },
      async (tx) => {
        await bindItemModel(tx, {
          familyId: scope.familyId,
          itemId,
          actorUserId: scope.userId,
          modelId: model.modelId,
          revisionDigest: model.contentDigest,
          overrides: { primaryColor: '#112233', scale: 1.2 },
          currentBinding: { modelRevision: null, revisionDigest: null },
          expectedVersion: 1,
        });
      },
    );
    const binding = await readBinding(itemId);
    expect(binding.model_id).toBe(model.modelId);
    expect(binding.model_revision_digest).toBe(model.contentDigest);
    expect(binding.model_revision).toBeNull();
    expect(binding.model_override).toEqual({ primaryColor: '#112233', scale: 1.2 });
    expect(binding.version).toBe(2);
  });

  it('解析：精确可用返回 manifest/缩略图/IR/测量，不读旧 clay 表', async () => {
    const model = await seedModel({ seed: 'resolve1', familyId: familyA.familyId, current: true });
    const itemId = await seedItem();
    const scope = scopeOf(familyA);
    await uow.run(
      { familyId: scope.familyId, userId: scope.userId, memberId: scope.memberId, role: 'owner' },
      { requestId },
      async (tx) => {
        await bindItemModel(tx, {
          familyId: scope.familyId,
          itemId,
          actorUserId: scope.userId,
          modelId: model.modelId,
          revisionDigest: model.contentDigest,
          overrides: null,
          currentBinding: { modelRevision: null, revisionDigest: null },
        });
      },
    );
    const row = await pool.query(
      `SELECT model_id, model_revision, model_revision_digest FROM items WHERE id = $1`,
      [itemId],
    );
    const resolution = await resolveItemModelForRow(
      pool as unknown as SqlExecutor,
      scope.familyId,
      row.rows[0] as never,
    );
    expect(resolution?.status).toBe('exact');
    expect(resolution?.modelName).toBe('测试模型 resolve1');
    expect(resolution?.scope).toBe('family');
    expect(resolution?.revisionDigest).toBe(model.contentDigest);
    expect(resolution?.currentRevisionDigest).toBe(model.contentDigest);
    expect(resolution?.manifestUrl).toBe(
      `/api/v1/models/${model.modelId}/revisions/${model.contentDigest}`,
    );
    expect(resolution?.thumbUrl).toBe(`/api/v1/model-assets/${model.assets[1]!.digest.slice(7)}`);
    expect(resolution?.irUrl).toBe(`/api/v1/model-assets/${model.assets[0]!.digest.slice(7)}`);
    expect(resolution?.irHash).toBe(model.assets[0]!.digest.slice(7));
    expect(resolution?.stats).toEqual({ nodes: 40, parts: 8, triangles: 4200 });
    expect(resolution?.displayDimsCm).toEqual({ w: 9, h: 9, d: 10.5 });
  });

  it('旧序号绑定经迁移桥解析为摘要并可读', async () => {
    const model = await seedModel({ seed: 'legacy1', familyId: familyA.familyId, current: true });
    await pool.query(
      `INSERT INTO model_revision_legacy_map (model_id, legacy_revision, content_digest)
       VALUES ($1, 7, $2)`,
      [model.modelId, model.contentDigest],
    );
    // 旧绑定只有 revision 序号（新摘要列为空）：解析器经迁移桥推导摘要。
    const resolution = await resolveItemModel(
      pool as unknown as SqlExecutor,
      {
        familyId: familyA.familyId,
        modelId: model.modelId,
        modelRevision: 7,
        modelRevisionDigest: null,
      },
    );
    expect(resolution?.status).toBe('exact');
    expect(resolution?.revisionDigest).toBe(model.contentDigest);
    expect(await resolveLegacyBindingDigest(pool as unknown as SqlExecutor, model.modelId, 7)).toBe(
      model.contentDigest,
    );
  });

  it('不可见模型/跨家庭：404，不泄露存在性', async () => {
    const foreignModel = await seedModel({ seed: 'foreign1', familyId: familyB.familyId, current: true });
    const itemId = await seedItem();
    const scope = scopeOf(familyA);
    await expect(
      uow.run(
        { familyId: scope.familyId, userId: scope.userId, memberId: scope.memberId, role: 'owner' },
        { requestId },
        async (tx) =>
          bindItemModel(tx, {
            familyId: scope.familyId,
            itemId,
            actorUserId: scope.userId,
            modelId: foreignModel.modelId,
            revisionDigest: foreignModel.contentDigest,
            overrides: null,
            currentBinding: { modelRevision: null, revisionDigest: null },
          }),
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', statusCode: 404 });
  });

  it('current 规则：非当前 revision 拒绝；已绑定旧 revision 重复提交幂等', async () => {
    const model = await seedModel({ seed: 'current1', familyId: familyA.familyId, current: true });
    const itemId = await seedItem();
    const scope = scopeOf(familyA);
    const otherDigest = digest('current1e');
    await pool.query(
      `INSERT INTO model_revisions (
         model_id, content_digest, runtime_profile, ir_asset_digest, assets, version_vector, measurements, evaluation,
         review_status, reviewed_at, reviewed_by)
       VALUES ($1,$2,'clay-runtime/4',$3,$4::jsonb,'{}'::jsonb,'{}'::jsonb,'{}'::jsonb,'approved',now(),$5)`,
      [
        model.modelId,
        otherDigest,
        model.assets[0]!.digest,
        JSON.stringify(model.assets),
        familyA.userId,
      ],
    );
    // 绑定当前 revision 成功。
    await uow.run(
      { familyId: scope.familyId, userId: scope.userId, memberId: scope.memberId, role: 'owner' },
      { requestId },
      async (tx) =>
        bindItemModel(tx, {
          familyId: scope.familyId,
          itemId,
          actorUserId: scope.userId,
          modelId: model.modelId,
          revisionDigest: model.contentDigest,
          overrides: null,
          currentBinding: { modelRevision: null, revisionDigest: null },
        }),
    );
    // 模型发布到另一 revision：换绑到非当前 revision 被拒绝。
    await pool.query(
      `UPDATE models SET current_revision_digest = $2, published_at = now() WHERE id = $1`,
      [model.modelId, otherDigest],
    );
    await expect(
      uow.run(
        { familyId: scope.familyId, userId: scope.userId, memberId: scope.memberId, role: 'owner' },
        { requestId },
        async (tx) =>
          bindItemModel(tx, {
            familyId: scope.familyId,
            itemId,
            actorUserId: scope.userId,
            modelId: model.modelId,
            revisionDigest: model.contentDigest,
            overrides: null,
            currentBinding: { modelRevision: null, revisionDigest: null },
          }),
      ),
    ).rejects.toMatchObject({ code: 'MODEL_VALIDATION_FAILED', statusCode: 422 });
    // 已绑定同一 revision 的重复提交允许（保留旧绑定）。
    const row = await pool.query(
      `SELECT model_revision, model_revision_digest FROM items WHERE id = $1`,
      [itemId],
    );
    await uow.run(
      { familyId: scope.familyId, userId: scope.userId, memberId: scope.memberId, role: 'owner' },
      { requestId },
      async (tx) =>
        bindItemModel(tx, {
          familyId: scope.familyId,
          itemId,
          actorUserId: scope.userId,
          modelId: model.modelId,
          revisionDigest: model.contentDigest,
          overrides: null,
          currentBinding: {
            modelRevision: (row.rows[0] as { model_revision: number | null }).model_revision,
            revisionDigest: (row.rows[0] as { model_revision_digest: string | null })
              .model_revision_digest,
          },
        }),
    );
    const binding = await readBinding(itemId);
    expect(binding.model_revision_digest).toBe(model.contentDigest);
  });

  it('RuntimeProfile 不匹配/资产缺失：解析为 unavailable，不回退其他 revision', async () => {
    const model = await seedModel({ seed: 'profile1', familyId: familyA.familyId, current: true });
    const itemId = await seedItem();
    await pool.query(
      `UPDATE items SET model_id = $2, model_revision_digest = $3 WHERE id = $1`,
      [itemId, model.modelId, model.contentDigest],
    );
    await pool.query(`UPDATE library_state SET active_runtime_profile = 'clay-runtime/5' WHERE id = 1`);
    const row = await pool.query(
      `SELECT model_id, model_revision, model_revision_digest FROM items WHERE id = $1`,
      [itemId],
    );
    const profileMismatch = await resolveItemModelForRow(
      pool as unknown as SqlExecutor,
      familyA.familyId,
      row.rows[0] as never,
    );
    expect(profileMismatch?.status).toBe('unavailable');
    expect(profileMismatch?.reason).toBe('runtime_profile_mismatch');
    expect(profileMismatch?.irUrl).toBeNull();
    expect(profileMismatch?.manifestUrl).not.toBeNull();

    // 复位 profile 并删除 hero 文件 → 资产缺失（不替代占位）。
    await pool.query(`UPDATE library_state SET active_runtime_profile = 'clay-runtime/4' WHERE id = 1`);
    await pool.query(`DELETE FROM files WHERE sha256 = $1::bytea`, [
      Buffer.from(model.assets[1]!.digest.slice('sha256:'.length), 'hex'),
    ]);
    const assetMissing = await resolveItemModelForRow(
      pool as unknown as SqlExecutor,
      familyA.familyId,
      row.rows[0] as never,
    );
    expect(assetMissing?.status).toBe('unavailable');
    expect(assetMissing?.reason).toBe('asset_missing');
  });

  it('解绑：清除绑定、保留物品与覆盖参数、绑定计数归零', async () => {
    const model = await seedModel({ seed: 'clear1', familyId: familyA.familyId, current: true });
    const itemId = await seedItem();
    const scope = scopeOf(familyA);
    await uow.run(
      { familyId: scope.familyId, userId: scope.userId, memberId: scope.memberId, role: 'owner' },
      { requestId },
      async (tx) =>
        bindItemModel(tx, {
          familyId: scope.familyId,
          itemId,
          actorUserId: scope.userId,
          modelId: model.modelId,
          revisionDigest: model.contentDigest,
          overrides: { primaryColor: '#445566' },
          currentBinding: { modelRevision: null, revisionDigest: null },
        }),
    );
    const before = await readBinding(itemId);
    await uow.run(
      { familyId: scope.familyId, userId: scope.userId, memberId: scope.memberId, role: 'owner' },
      { requestId },
      async (tx) =>
        clearItemModelBinding(tx, {
          familyId: scope.familyId,
          itemId,
          actorUserId: scope.userId,
          expectedVersion: before.version,
        }),
    );
    const after = await readBinding(itemId);
    expect(after.model_id).toBeNull();
    expect(after.model_revision).toBeNull();
    expect(after.model_revision_digest).toBeNull();
    expect(after.model_override).toEqual({ primaryColor: '#445566' });
    const count = await createItemModelBindingPort().countBindings(
      pool as unknown as never,
      model.modelId,
    );
    expect(count).toBe(0);
  });
});

describe('删除守卫与回收站绑定', () => {
  it('回收站软删物品仍计入绑定守卫：删除模型返回 409 MODEL_IN_USE', async () => {
    const model = await seedModel({ seed: 'trashGuard', familyId: familyA.familyId, current: true });
    const itemId = await seedItem();
    // 模拟回收站：绑定后软删物品；items.model_revision_digest 的复合外键对软删行仍生效。
    await pool.query(
      `UPDATE items
          SET model_id = $2, model_revision_digest = $3, model_override = '{}'::jsonb,
              version = version + 1
        WHERE id = $1`,
      [itemId, model.modelId, model.contentDigest],
    );
    await pool.query(`UPDATE items SET deleted_at = now() WHERE id = $1`, [itemId]);
    const scope = scopeOf(familyA);
    const services = createModelLibraryServices({
      uow,
      binding: createItemModelBindingPort() as never,
      assets: createMediaModelAssetPort() as never,
      clock: () => new Date('2026-11-09T08:00:00.000Z'),
    });
    const ctx = { requestId, actor: scope };
    const detail = await services.catalog.detail(ctx, model.modelId);
    await expect(
      services.models.deleteModel(ctx, model.modelId, detail.version),
    ).rejects.toMatchObject({
      code: 'MODEL_IN_USE',
      extension: { references: { bindings: 1, activeTargets: 0, activeRuns: 0 } },
    });
    // 防御：即使绕过应用层守卫，数据库 23503 也不会把删除变成 500（API 错误映射为 409）。
    await expect(pool.query(`DELETE FROM models WHERE id = $1`, [model.modelId])).rejects.toMatchObject({
      code: '23503',
    });
  });
});

describe('批次详情 target 逐项状态', () => {
  it('GET /model-batches/:batchId 返回 targets[] 与状态', async () => {
    const model = await seedModel({ seed: 'batch1', familyId: familyA.familyId, current: false });
    const batchId = randomUUID();
    await pool.query(
      `INSERT INTO model_batches (id, name, status, created_by) VALUES ($1, '测试批次', 'open', $2)`,
      [batchId, familyA.userId],
    );
    const targetId = randomUUID();
    await pool.query(
      `INSERT INTO model_targets (id, model_id, batch_id, spec, status, created_by)
       VALUES ($1, $2, $3, '{"shape":"box"}'::jsonb, 'queued', $4)`,
      [targetId, model.modelId, batchId, familyA.userId],
    );
    const services = createModelLibraryServices({
      uow,
      binding: createItemModelBindingPort() as never,
      assets: createMediaModelAssetPort() as never,
      clock: () => new Date('2026-11-09T08:00:00.000Z'),
    });
    const detail = await services.workbench.getBatch(
      {
        requestId,
        actor: {
          userId: familyA.userId,
          memberId: familyA.memberId,
          familyId: familyA.familyId,
          role: 'owner',
        },
      },
      batchId,
    );
    expect(detail.id).toBe(batchId);
    expect(detail.targets).toHaveLength(1);
    expect(detail.targets[0]).toMatchObject({
      id: targetId,
      modelId: model.modelId,
      status: 'queued',
    });
  });
});
