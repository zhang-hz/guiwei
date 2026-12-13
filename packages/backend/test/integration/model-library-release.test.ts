/**
 * 模型库发行链与 RuntimeProfile 集成测试（真实数据库，独立 schema）。
 *
 * 覆盖：
 * - 导出确定性（同一当前集重复导出得到同一 manifestDigest）与导出缺口（profile 不符整体失败）；
 * - 导入 dry-run/apply 全量替换、no-op 幂等、目标独有系统模型删除、计划过期与冲突整包失败；
 * - 家庭作用域同 id 冲突、被绑定删除冲突、缺资产冲突与重复 id 冲突；
 * - 导入资产内容寻址暂存幂等；
 * - RuntimeProfile preflight 映射/缺口与原子 cutover（当前值、当前指针与绑定同时迁移；同值 no-op）。
 *
 * 隔离：使用 `guiwei_test` 库并在用例前重建 `public` schema；测试串行执行（集成配置 maxWorkers=1）。
 * 端口替身：物品绑定端口用内存实现（记录绑定并在 cutover 时迁移）；媒体资产端口使用真实实现
 * （测试内直接登记 files 行）。
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow';
import {
  createLocalMediaStore,
  createMediaModelAssetPort,
} from '../../src/modules/media/index';
import {
  assertAssetInventory,
  computeRevisionContentDigest,
} from '../../src/modules/clay/model-library/content';
import {
  createModelLibraryServices,
  type ModelBindingPort,
  type ModelLibraryActor,
  type ModelLibraryServices,
  type ModelRevisionAssetRow,
} from '../../src/modules/clay/model-library/index';
import {
  computeManifestDigest,
  normalizeReleaseManifest,
} from '../../src/modules/clay/model-library/release-manifest';
import {
  ensureReleaseModel,
  publishReleaseModel,
  upsertReleaseRevision,
} from '../../src/modules/clay/model-library/release-repository';
import {
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
  type FamilyFixture,
} from '../support/database-fixture';

let pool: Pool;
let uow: UnitOfWork;
let services: ModelLibraryServices;
let assetPort: ReturnType<typeof createMediaModelAssetPort>;
let familyA: FamilyFixture;
let mediaRoot: string;

/** 固定时钟。 */
const FIXED_NOW = new Date('2026-12-01T08:00:00.000Z');

/** 测试中使用的当前 RuntimeProfile 与升级目标。 */
const ACTIVE_PROFILE = 'clay-runtime/4';
const TARGET_PROFILE = 'clay-runtime/5';

/** 内存绑定：itemId → { modelId, digest }。 */
const bindings = new Map<string, { readonly modelId: string; readonly digest: string }>();

/** 内存绑定端口（真实绑定列迁移前的契约替身；cutover 时迁移摘要）。 */
const bindingPort: ModelBindingPort = {
  async countBindings(_executor, modelId) {
    return [...bindings.values()].filter((binding) => binding.modelId === modelId).length;
  },
  async listBindings(_executor, modelId, limit) {
    return [...bindings.entries()]
      .filter(([, binding]) => binding.modelId === modelId)
      .slice(0, limit)
      .map(([itemId, binding]) => ({ itemId, boundDigest: binding.digest }));
  },
  async assertBindable() {
    // no-op：测试只验证端口被调用。
  },
  async bind(_executor, input) {
    bindings.set(input.itemId, { modelId: input.modelId, digest: input.contentDigest });
  },
  async listBoundRevisions() {
    return [...bindings.entries()].map(([itemId, binding]) => ({
      itemId,
      modelId: binding.modelId,
      familyId: familyA.familyId,
      boundDigest: binding.digest,
    }));
  },
  async migrateRevisionMappings(_executor, input) {
    let migrated = 0;
    for (const mapping of input.mappings) {
      for (const [itemId, binding] of bindings) {
        if (binding.modelId === mapping.modelId && binding.digest === mapping.fromDigest) {
          bindings.set(itemId, { modelId: mapping.modelId, digest: mapping.toDigest });
          migrated += 1;
        }
      }
    }
    return migrated;
  },
};

/** 构造执行者（环境级命令只校验管理员角色；家庭字段不影响系统事务）。 */
function actor(): ModelLibraryActor {
  return {
    userId: familyA.userId,
    memberId: familyA.memberId,
    familyId: familyA.familyId,
    role: 'owner',
  };
}

/** 命令上下文。 */
function context(): { requestId: string; actor: ModelLibraryActor } {
  return { requestId: `ml-release-test-${randomUUID()}`, actor: actor() };
}

/** 池执行器（仓储函数只需要 `query`）。 */
const executor = {
  query: (text: string, values?: readonly unknown[]) =>
    pool.query(text, values === undefined ? undefined : [...values]),
} as unknown as Parameters<typeof ensureReleaseModel>[0];

/** 构造合法资产清单（ir + hero + front）。 */
function assetsFor(seed: string): ModelRevisionAssetRow[] {
  const digest = (suffix: string): string =>
    `sha256:${createHash('sha256').update(`${seed}:${suffix}`).digest('hex')}`;
  return [
    { digest: digest('a'), role: 'ir', ordinal: 0, sizeBytes: 2048, mime: 'application/json' },
    { digest: digest('b'), role: 'preview_hero', ordinal: 0, sizeBytes: 1024, mime: 'image/webp' },
    { digest: digest('c'), role: 'preview_front', ordinal: 0, sizeBytes: 1024, mime: 'image/webp' },
  ];
}

/** 登记媒体文件行（系统资产 family_id 为空）。 */
async function registerFiles(
  assets: readonly ModelRevisionAssetRow[],
  familyId: string | null = null,
): Promise<void> {
  for (const asset of assets) {
    const sha256Hex = asset.digest.slice('sha256:'.length);
    await pool.query(
      `INSERT INTO files (id, family_id, storage_key, sha256, mime, size_bytes, kind, state, committed_at)
       VALUES ($1, $2, $3, $4::bytea, $5, $6, 'model_preview', 'committed', now())
       ON CONFLICT (storage_key) DO NOTHING`,
      [
        randomUUID(),
        familyId,
        `objects/${sha256Hex}.bin`,
        Buffer.from(sha256Hex, 'hex'),
        asset.mime,
        asset.sizeBytes,
      ],
    );
  }
}

/**
 * 直接登记一个已发布系统模型（导出/导入测试的确定性夹具）。
 *
 * @param seed 资产与名称种子。
 * @param options 展示名、RuntimeProfile 与元数据覆盖。
 * @returns 模型 id、内容摘要与资产清单。
 */
async function seedSystemModel(
  seed: string,
  options: {
    readonly name?: string;
    readonly profile?: string;
    readonly published?: boolean;
    readonly id?: string;
  } = {},
): Promise<{
  modelId: string;
  contentDigest: string;
  assets: ModelRevisionAssetRow[];
}> {
  const assets = assetsFor(seed);
  assertAssetInventory(assets[0]!.digest, assets);
  await registerFiles(assets);
  const runtimeProfile = options.profile ?? ACTIVE_PROFILE;
  const versionVector = { ir: '2', kit: '1.4.0', compiler: '1.6.0' };
  const contentDigest = computeRevisionContentDigest({
    runtimeProfile,
    sourceDigest: null,
    irAssetDigest: assets[0]!.digest,
    assets,
    versionVector,
  });
  const modelId = options.id ?? randomUUID();
  const metadata = {
    name: options.name ?? `系统模型 ${seed}`,
    description: null,
    category: null,
    tags: [] as string[],
    coverAssetDigest: null,
  };
  await ensureReleaseModel(executor, { id: modelId, metadata, now: FIXED_NOW });
  await upsertReleaseRevision(executor, {
    modelId,
    contentDigest,
    runtimeProfile,
    irAssetDigest: assets[0]!.digest,
    assets,
    versionVector,
    measurements: { sizeCm: [9, 9, 10.5] },
    evaluation: { ruleVersion: 'clay-rubric/6' },
    now: FIXED_NOW,
  });
  if (options.published !== false) {
    const published = await publishReleaseModel(executor, {
      id: modelId,
      metadata,
      currentRevisionDigest: contentDigest,
      publishedAt: FIXED_NOW,
      now: FIXED_NOW,
    });
    expect(published).not.toBeNull();
  }
  return { modelId, contentDigest, assets };
}

/** 读取发行链状态行。 */
async function libraryState(): Promise<{
  profile: string;
  catalogVersion: number;
  releaseDigest: string | null;
}> {
  const result = await pool.query<{
    active_runtime_profile: string;
    catalog_version: string;
    current_release_digest: string | null;
  }>(
    `SELECT active_runtime_profile, catalog_version::text, current_release_digest
       FROM library_state WHERE id = 1`,
  );
  const row = result.rows[0]!;
  return {
    profile: row.active_runtime_profile,
    catalogVersion: Number(row.catalog_version),
    releaseDigest: row.current_release_digest,
  };
}

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  uow = createUnitOfWork({ pool });
  familyA = await createFamilyFixture(pool);
  mediaRoot = await mkdtemp(join(tmpdir(), 'guiwei-release-test-'));
  assetPort = createMediaModelAssetPort(createLocalMediaStore({ root: mediaRoot }));
  services = createModelLibraryServices({
    uow,
    binding: bindingPort,
    assets: assetPort as unknown as Parameters<typeof createModelLibraryServices>[0]['assets'],
    clock: () => FIXED_NOW,
  });
});

afterAll(async () => {
  await rm(mediaRoot, { recursive: true, force: true });
  await closeTestPool(pool);
});

describe('发行物导出', () => {
  it('同一当前集重复导出得到同一 manifestDigest（exportedAt 不参与摘要）', async () => {
    await seedSystemModel('export-deterministic-a');
    await seedSystemModel('export-deterministic-b');
    const first = await services.release.export(context());
    const second = await services.release.export(context());
    expect(first.manifestDigest).toBe(second.manifestDigest);
    expect(first.manifest.models.map((model) => model.id).sort()).toEqual(
      second.manifest.models.map((model) => model.id).sort(),
    );
    expect(first.manifest.assets.length).toBeGreaterThan(0);
  });

  it('当前 revision 的 RuntimeProfile 不是当前值时整体失败并返回缺口', async () => {
    const stale = await seedSystemModel('export-profile-stale', { profile: 'clay-runtime/3' });
    await expect(services.release.export(context())).rejects.toMatchObject({
      code: 'MODEL_REVISION_NOT_PUBLISHABLE',
      extension: {
        gaps: expect.arrayContaining([
          expect.objectContaining({ kind: 'profile_mismatch', modelId: stale.modelId }),
        ]),
      },
    });
    // 清除过期模型，避免影响后续用例的当前集。
    await pool.query(`DELETE FROM models WHERE id = $1`, [stale.modelId]);
  });
});

describe('发行物导入 dry-run / apply', () => {
  it('导入自身导出结果是 no-op；apply 不写数据', async () => {
    const exported = await services.release.export(context());
    const plan = await services.release.previewImport(context(), exported.manifest);
    expect(plan.action).toBe('noop');
    expect(plan.planDigest).toMatch(/^sha256:[0-9a-f]{64}$/u);
    const applied = await services.release.applyImport(context(), {
      manifest: exported.manifest,
      planDigest: plan.planDigest,
    });
    expect(applied.applied).toBe(false);
  });

  it('全量替换：新增/更新/删除目标独有系统模型并写入 current_release_digest', async () => {
    const first = await seedSystemModel('replace-keep', { name: '保留模型' });
    const exported = await services.release.export(context());
    // 目标侧新增模型（带 revision 资产引用）并修改已有模型元数据。
    const extra = await seedSystemModel('replace-extra', { name: '目标独有模型' });
    await assetPort.attachRevision(executor as never, {
      modelId: extra.modelId,
      contentDigest: extra.contentDigest,
      sha256Hexes: extra.assets.map((asset) => asset.digest.slice('sha256:'.length)),
    });
    await pool.query(`UPDATE models SET name = '保留模型-改', version = version + 1 WHERE id = $1`, [
      first.modelId,
    ]);
    const plan = await services.release.previewImport(context(), exported.manifest);
    expect(plan.action).toBe('apply');
    expect(plan.remove.map((entry) => entry.name)).toContain('目标独有模型');
    expect(plan.update.map((entry) => entry.id)).toContain(first.modelId);
    const applied = await services.release.applyImport(context(), {
      manifest: exported.manifest,
      planDigest: plan.planDigest,
    });
    expect(applied.applied).toBe(true);
    const state = await libraryState();
    expect(state.releaseDigest).toBe(exported.manifestDigest);
    const keep = await pool.query<{ name: string }>(`SELECT name FROM models WHERE id = $1`, [
      first.modelId,
    ]);
    expect(keep.rows[0]?.name).toBe('保留模型');
    const removed = await pool.query(`SELECT id FROM models WHERE name = '目标独有模型'`);
    expect(removed.rowCount).toBe(0);
    // release 移除与硬删共用 deleteModelRow：revision 资产 file_refs 必须在删除事务内解除。
    const refs = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM file_refs
        WHERE owner_type = 'model_revision' AND owner_id = $1`,
      [extra.modelId],
    );
    expect(refs.rows[0]?.count).toBe('0');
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
    expect(orphans.rows[0]?.count).toBe('0');
    // 再次预演应为 no-op。
    const again = await services.release.previewImport(context(), exported.manifest);
    expect(again.action).toBe('noop');
  });

  it('计划过期：目标状态变化后 apply 返回 MODEL_RELEASE_PLAN_STALE 且不写数据', async () => {
    const before = await libraryState();
    const exported = await services.release.export(context());
    const plan = await services.release.previewImport(context(), exported.manifest);
    await seedSystemModel('stale-new-draft', { published: false });
    await expect(
      services.release.applyImport(context(), {
        manifest: exported.manifest,
        planDigest: plan.planDigest,
      }),
    ).rejects.toMatchObject({ code: 'MODEL_RELEASE_PLAN_STALE' });
    const after = await libraryState();
    expect(after.releaseDigest).toBe(before.releaseDigest);
    expect(after.catalogVersion).toBe(before.catalogVersion);
  });

  it('被绑定删除整包失败（MODEL_RELEASE_CONFLICT）', async () => {
    const targetOnly = await seedSystemModel('conflict-bound');
    const exported = await services.release.export(context());
    bindings.set(randomUUID(), { modelId: targetOnly.modelId, digest: targetOnly.contentDigest });
    // 从发行物中移除该模型并重算摘要：目标独有且被绑定 → 删除冲突。
    const models = exported.manifest.models.filter((model) => model.id !== targetOnly.modelId);
    const manifest = {
      ...exported.manifest,
      models,
      manifestDigest: computeManifestDigest({
        formatVersion: exported.manifest.formatVersion,
        runtimeProfile: exported.manifest.runtimeProfile,
        models,
        assets: exported.manifest.assets,
      }),
    };
    const plan = await services.release.previewImport(context(), manifest);
    expect(plan.conflicts.some((conflict) => conflict.kind === 'bound_model_removal')).toBe(true);
    await expect(
      services.release.applyImport(context(), { manifest, planDigest: plan.planDigest }),
    ).rejects.toMatchObject({ code: 'MODEL_RELEASE_CONFLICT' });
    bindings.clear();
    await pool.query(`DELETE FROM models WHERE id = $1`, [targetOnly.modelId]);
  });

  it('家庭作用域同 id 冲突整包失败', async () => {
    const system = await seedSystemModel('family-collision');
    const exported = await services.release.export(context());
    await pool.query(`DELETE FROM models WHERE id = $1`, [system.modelId]);
    await pool.query(
      `INSERT INTO models (id, scope, family_id, name) VALUES ($1, 'family', $2, '家庭同 id 模型')`,
      [system.modelId, familyA.familyId],
    );
    const plan = await services.release.previewImport(context(), exported.manifest);
    expect(plan.conflicts.some((conflict) => conflict.kind === 'family_scope_collision')).toBe(
      true,
    );
    await expect(
      services.release.applyImport(context(), {
        manifest: exported.manifest,
        planDigest: plan.planDigest,
      }),
    ).rejects.toMatchObject({ code: 'MODEL_RELEASE_CONFLICT' });
    await pool.query(`DELETE FROM models WHERE id = $1`, [system.modelId]);
  });

  it('缺资产与重复 id 进入预演冲突清单', async () => {
    const target = await seedSystemModel('asset-missing');
    const exported = await services.release.export(context());
    const missingAsset = exported.manifest.models
      .find((model) => model.id === target.modelId)
      ?.currentRevision.assets[1];
    expect(missingAsset).toBeDefined();
    await pool.query(`DELETE FROM files WHERE sha256 = $1::bytea`, [
      Buffer.from(missingAsset!.digest.slice('sha256:'.length), 'hex'),
    ]);
    const assetPlan = await services.release.previewImport(context(), exported.manifest);
    expect(assetPlan.conflicts.some((conflict) => conflict.kind === 'asset_missing')).toBe(true);
    // 恢复被删除的媒体文件行，避免影响后续导出。
    await registerFiles([missingAsset!]);
    const duplicatedModels = [...exported.manifest.models, exported.manifest.models[0]!];
    const duplicateManifest = {
      ...exported.manifest,
      models: duplicatedModels,
      manifestDigest: computeManifestDigest({
        formatVersion: exported.manifest.formatVersion,
        runtimeProfile: exported.manifest.runtimeProfile,
        models: duplicatedModels,
        assets: exported.manifest.assets,
      }),
    };
    const duplicatePlan = await services.release.previewImport(context(), duplicateManifest);
    expect(duplicatePlan.conflicts.some((conflict) => conflict.kind === 'duplicate_id')).toBe(
      true,
    );
  });
});

describe('导入资产暂存', () => {
  it('同摘要重复暂存是幂等 no-op，摘要不符 422', async () => {
    const bytes = Buffer.from('model-library-staging-bytes', 'utf8');
    const sha256Hex = createHash('sha256').update(bytes).digest('hex');
    const first = await services.release.stageAsset(context(), {
      sha256Hex,
      bytes,
      mime: 'application/json',
    });
    expect(first.digest).toBe(`sha256:${sha256Hex}`);
    const second = await services.release.stageAsset(context(), {
      sha256Hex,
      bytes,
      mime: 'application/json',
    });
    expect(second.sizeBytes).toBe(bytes.length);
    await expect(
      services.release.stageAsset(context(), {
        sha256Hex,
        bytes: Buffer.from('different', 'utf8'),
        mime: 'application/json',
      }),
    ).rejects.toMatchObject({ code: 'MODEL_ASSET_INVALID' });
    const refs = await pool.query(
      `SELECT count(*)::text AS count FROM file_refs
        WHERE owner_type = 'model_release_staging' AND owner_revision = $1`,
      [`sha256:${sha256Hex}`],
    );
    expect(refs.rows[0]?.count).toBe('1');
  });
});

describe('RuntimeProfile preflight 与 cutover', () => {
  it('映射/缺口/计划摘要与原子切换', async () => {
    bindings.clear();
    await pool.query(`DELETE FROM models`);
    // 老 profile 的当前 revision + 目标 profile 的 approved revision。
    const old = await seedSystemModel('profile-old', { profile: ACTIVE_PROFILE });
    const newAssets = assetsFor('profile-target-new');
    await registerFiles(newAssets);
    const newDigest = computeRevisionContentDigest({
      runtimeProfile: TARGET_PROFILE,
      sourceDigest: null,
      irAssetDigest: newAssets[0]!.digest,
      assets: newAssets,
      versionVector: { ir: '3', kit: '2.0.0', compiler: '2.0.0' },
    });
    await upsertReleaseRevision(executor, {
      modelId: old.modelId,
      contentDigest: newDigest,
      runtimeProfile: TARGET_PROFILE,
      irAssetDigest: newAssets[0]!.digest,
      assets: newAssets,
      versionVector: { ir: '3', kit: '2.0.0', compiler: '2.0.0' },
      measurements: {},
      evaluation: {},
      now: FIXED_NOW,
    });
    const itemId = randomUUID();
    bindings.set(itemId, { modelId: old.modelId, digest: old.contentDigest });
    const preflight = await services.profile.preflight(context(), TARGET_PROFILE);
    expect(preflight.activeProfile).toBe(ACTIVE_PROFILE);
    expect(preflight.canApply).toBe(true);
    expect(preflight.bindingCount).toBe(1);
    const mapping = preflight.revisionMappings.find(
      (entry) => entry.modelId === old.modelId && entry.fromDigest === old.contentDigest,
    );
    expect(mapping?.toDigest).toBe(newDigest);
    const applied = await services.profile.cutover(context(), {
      targetProfile: TARGET_PROFILE,
      planDigest: preflight.planDigest,
      revisionMappings: preflight.revisionMappings,
    });
    expect(applied.applied).toBe(true);
    expect(applied.activeProfile).toBe(TARGET_PROFILE);
    expect(applied.migratedBindings).toBe(1);
    const state = await libraryState();
    expect(state.profile).toBe(TARGET_PROFILE);
    expect(state.releaseDigest).toBeNull();
    const pointer = await pool.query<{ current_revision_digest: string }>(
      `SELECT current_revision_digest FROM models WHERE id = $1`,
      [old.modelId],
    );
    expect(pointer.rows[0]?.current_revision_digest).toBe(newDigest);
    expect(bindings.get(itemId)?.digest).toBe(newDigest);
    // 同 targetProfile 再次 cutover 是 no-op。
    const noop = await services.profile.cutover(context(), {
      targetProfile: TARGET_PROFILE,
      planDigest: preflight.planDigest,
      revisionMappings: preflight.revisionMappings,
    });
    expect(noop.applied).toBe(false);
    // 还原当前 profile 与指针，避免影响其他用例（环境级测试共享一个库）。
    await pool.query(`UPDATE library_state SET active_runtime_profile = $1 WHERE id = 1`, [
      ACTIVE_PROFILE,
    ]);
    await pool.query(`UPDATE models SET current_revision_digest = $2 WHERE id = $1`, [
      old.modelId,
      old.contentDigest,
    ]);
    await pool.query(
      `UPDATE models SET current_revision_digest = NULL, published_at = NULL, published_by = NULL WHERE id = $1`,
      [old.modelId],
    );
    await pool.query(`DELETE FROM models WHERE id = $1`, [old.modelId]);
    bindings.clear();
  });

  it('目标 profile 缺少可用 revision 时 preflight 报缺口并阻塞切换', async () => {
    bindings.clear();
    await pool.query(`DELETE FROM models`);
    await pool.query(`UPDATE library_state SET active_runtime_profile = $1 WHERE id = 1`, [
      ACTIVE_PROFILE,
    ]);
    const old = await seedSystemModel('profile-gap', { profile: ACTIVE_PROFILE });
    bindings.set(randomUUID(), { modelId: old.modelId, digest: old.contentDigest });
    const preflight = await services.profile.preflight(context(), 'clay-runtime/9');
    expect(preflight.canApply).toBe(false);
    expect(preflight.gaps.some((gap) => gap.kind === 'uncompilable')).toBe(true);
    await expect(
      services.profile.cutover(context(), {
        targetProfile: 'clay-runtime/9',
        planDigest: preflight.planDigest,
        revisionMappings: preflight.revisionMappings,
      }),
    ).rejects.toMatchObject({ code: 'MODEL_PROFILE_PREFLIGHT_GAP' });
    bindings.clear();
    await pool.query(`DELETE FROM models WHERE id = $1`, [old.modelId]);
  });
});

describe('发行物结构规范化', () => {
  it('manifestDigest 与规范化摘要不一致时 422', async () => {
    const exported = await services.release.export(context());
    const invalid = { ...exported.manifest, manifestDigest: `sha256:${'0'.repeat(64)}` };
    expect(() => normalizeReleaseManifest(invalid)).toThrow();
    await expect(services.release.previewImport(context(), invalid)).rejects.toMatchObject({
      code: 'MODEL_RELEASE_INVALID',
    });
  });
});
