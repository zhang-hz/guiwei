/**
 * 模型库生成接收集成测试（真实数据库，独立 schema）：模型库 Run ↔ 内容链生产 Run/任务、
 * 候选 revision 登记、家庭预览确认绑定、系统审核发布与取消收敛。
 *
 * 隔离：`guiwei_test` 库重建 public schema；串行执行。Worker 不启动：测试直接调用模型库命令服务
 * 模拟 Worker 回调（`markRunRunning`/`registerCandidate`），只验证命令与事务边界。
 *
 * 覆盖矩阵：
 * - 家庭：create model → target → run → 生成端口建立执行引用 → 候选登记 → 预览确认同事务发布+绑定；
 * - 系统：管理员 create→target→run→候选登记→审核通过→发布当前指针；普通成员系统写 403；
 * - 规格：非法 spec 422；部署关闭 AI=503 `NOT_READY`，家庭/成员关闭 AI=403 `FORBIDDEN`；
 * - 生成不写旧 `model_workspaces`（继续/检查才创建临时桥接行，`model_id` 恒为 NULL）；
 * - 取消：queued run 取消同时取消执行侧任务/Run，且不遗留临时工作区。
 */
import { createHash, randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow';
import { JobsService } from '../../src/jobs/service';
import { RunsService } from '../../src/runs/service';
import { createItemModelBindingPort } from '../../src/modules/items/model-binding-port';
import { createMediaModelAssetPort } from '../../src/modules/media/model-asset-port';
import {
  computeRevisionContentDigest,
} from '../../src/modules/clay/model-library/content';
import {
  createModelLibraryGenerationPort,
  createModelLibraryServices,
  type ModelLibraryActor,
  type ModelLibraryServices,
  type ModelRevisionAssetRow,
  requireActiveRuntimeProfile,
} from '../../src/modules/clay/model-library/index';
import {
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
  type FamilyFixture,
} from '../support/database-fixture';

let pool: Pool;
let uow: UnitOfWork;
let jobs: JobsService;
let runs: RunsService;
let services: ModelLibraryServices;
let familyA: FamilyFixture;
let familyB: FamilyFixture;
let itemA: string;

/** 命令上下文。 */
function context(actor: ModelLibraryActor): { readonly requestId: string; readonly actor: ModelLibraryActor } {
  return { requestId: `ml-gen-${randomUUID()}`, actor };
}

/** 构造执行者。 */
function actorOf(fixture: FamilyFixture, role: ModelLibraryActor['role'] = 'owner'): ModelLibraryActor {
  return {
    userId: fixture.userId,
    memberId: fixture.memberId,
    familyId: fixture.familyId,
    role,
  };
}

/** 构造合法资产清单（ir + hero + front）；摘要对种子取哈希，保证 sha256 十六进制格式。 */
function assetsFor(seed: string): ModelRevisionAssetRow[] {
  const digest = (suffix: string): string =>
    `sha256:${createHash('sha256').update(`${seed}:${suffix}`).digest('hex')}`;
  return [
    { digest: digest('a'), role: 'ir', ordinal: 0, sizeBytes: 2048, mime: 'application/json' },
    { digest: digest('b'), role: 'preview_hero', ordinal: 0, sizeBytes: 1024, mime: 'image/webp' },
    { digest: digest('c'), role: 'preview_front', ordinal: 0, sizeBytes: 1024, mime: 'image/webp' },
  ];
}

/** 登记媒体文件行（资产端口按 sha256 解析；IR 资产在真实生成链由 Worker 落盘）。 */
async function registerFiles(
  familyId: string | null,
  assets: readonly ModelRevisionAssetRow[],
): Promise<void> {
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

/** 构造候选 revision（Worker 成功回调的结构）。 */
async function candidateFor(
  runId: string,
  seed: string,
  familyId: string | null,
): Promise<{ readonly contentDigest: string; readonly runtimeProfile: string }> {
  const runtimeProfile = await requireActiveRuntimeProfile(pool);
  const assets = assetsFor(seed);
  const versionVector = { irVersion: 2, kitVersion: '0.4.0', compilerVersion: '0.6.0' };
  const contentDigest = computeRevisionContentDigest({
    runtimeProfile,
    sourceDigest: `sha256:${'1'.repeat(64)}`,
    irAssetDigest: assets[0]!.digest,
    assets,
    versionVector,
  });
  await registerFiles(familyId, assets);
  await services.models.registerCandidate(context(actorOf(familyA)), {
    runId,
    contentDigest,
    runtimeProfile,
    sourceDigest: `sha256:${'1'.repeat(64)}`,
    sourceRef: null,
    irAssetDigest: assets[0]!.digest,
    assets,
    versionVector,
    measurements: { sizeCm: [9, 9, 10.5], triangles: 1200 },
    evaluation: { ruleVersion: 'clay-rubric/6', decision: 'approved', score: 0.92 },
  });
  return { contentDigest, runtimeProfile };
}

/** 读取模型库 Run 的执行引用与执行侧行。 */
async function executionRows(modelRunId: string): Promise<{
  readonly executionRef: string;
  readonly jobId: string;
  readonly runScope: string;
  readonly runFamilyId: string | null;
  readonly workspaceCount: number;
}> {
  const modelRun = await pool.query<{ execution_ref: string }>(
    `SELECT execution_ref FROM model_runs WHERE id = $1`,
    [modelRunId],
  );
  const executionRef = modelRun.rows[0]!.execution_ref;
  const run = await pool.query<{ job_id: string; scope: string; family_id: string | null }>(
    `SELECT job_id, scope, family_id FROM runs WHERE id = $1`,
    [executionRef],
  );
  const workspace = await pool.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM model_workspaces WHERE run_id = $1`,
    [executionRef],
  );
  return {
    executionRef,
    jobId: run.rows[0]!.job_id,
    runScope: run.rows[0]!.scope,
    runFamilyId: run.rows[0]!.family_id,
    workspaceCount: Number(workspace.rows[0]!.count),
  };
}

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  uow = createUnitOfWork({ pool });
  jobs = new JobsService({ pool, uow });
  runs = new RunsService({ pool, uow });
  familyA = await createFamilyFixture(pool);
  familyB = await createFamilyFixture(pool);
  // 家庭生成要求成员具备 AI 能力（family_members.ai_enabled 默认 false）；
  // familyB 保持默认关闭，用于验证家庭/成员维度关闭 AI 返回 FORBIDDEN。
  await pool.query(`UPDATE family_members SET ai_enabled = true WHERE family_id = $1`, [
    familyA.familyId,
  ]);
  itemA = randomUUID();
  await pool.query(`INSERT INTO items (id, family_id, name) VALUES ($1, $2, '测试物品')`, [
    itemA,
    familyA.familyId,
  ]);
  const generation = createModelLibraryGenerationPort({
    pool,
    jobs,
    runs,
    aiEnabled: true,
    generationEnabled: true,
  });
  services = createModelLibraryServices({
    uow,
    binding: createItemModelBindingPort(),
    assets: createMediaModelAssetPort(),
    generation,
  });
});

afterAll(async () => {
  await closeTestPool(pool);
});

describe('家庭生成 → 候选登记 → 预览确认绑定', () => {
  it('startRun 建立生产 Run/clay.generate 与 execution_ref（不写旧 workspace），候选登记推进 run/target', async () => {
    const ctx = context(actorOf(familyA));
    const model = await services.models.createModel(ctx, {
      scope: 'family',
      name: '家庭生成链模型',
      description: '一个带盖小盒',
      category: 'storage',
    });
    const target = await services.workbench.createTarget(ctx, model.id, {
      spec: {
        mode: 'create',
        description: '浅色木质',
        dimsCm: [9, 9, 10.5],
        color: '#D8C7B2',
        seed: 7,
      },
      itemId: itemA,
    });
    expect(target.status).toBe('queued');
    const started = await services.workbench.startRun(ctx, model.id, target.id);

    const execution = await executionRows(started.runId);
    expect(execution.executionRef).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
    );
    expect(execution.runScope).toBe('family');
    expect(execution.runFamilyId).toBe(familyA.familyId);
    // 新模型库生成不写旧 workspace（等待态身份在 runs.checkpoint），且不新增旧 clay_models 行。
    expect(execution.workspaceCount).toBe(0);
    const legacyModels = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM clay_models WHERE id = $1`,
      [model.id],
    );
    expect(Number(legacyModels.rows[0]!.count)).toBe(0);
    const job = await pool.query<{ type: string; status: string; family_id: string | null }>(
      `SELECT type, status, family_id FROM jobs WHERE id = $1`,
      [execution.jobId],
    );
    expect(job.rows[0]).toMatchObject({
      type: 'clay.generate',
      status: 'queued',
      family_id: familyA.familyId,
    });
    const runInput = await pool.query<{ input: { modelLibrary?: unknown } }>(
      `SELECT input FROM runs WHERE id = $1`,
      [execution.executionRef],
    );
    expect(runInput.rows[0]!.input.modelLibrary).toMatchObject({
      modelRunId: started.runId,
      targetId: target.id,
      modelId: model.id,
    });

    await services.models.markRunRunning(ctx, started.runId);
    const { contentDigest } = await candidateFor(started.runId, 'family1', familyA.familyId);
    const runView = await services.workbench.getRun(ctx, started.runId);
    expect(runView.status).toBe('succeeded');
    const manifest = await services.models.getManifest(ctx, model.id, contentDigest);
    expect(manifest.review?.status).toBe('pending');
    const detail = await services.catalog.detail(ctx, model.id);
    expect(detail.currentRevision).toBeNull();
  });

  it('previewConfirm 同事务批准、设置当前指针并绑定物品摘要', async () => {
    const ctx = context(actorOf(familyA));
    const model = await services.models.createModel(ctx, {
      scope: 'family',
      name: '家庭预览确认模型',
      category: 'storage',
    });
    const target = await services.workbench.createTarget(ctx, model.id, {
      spec: { mode: 'create', dimsCm: [8, 8, 8] },
      itemId: itemA,
    });
    const started = await services.workbench.startRun(ctx, model.id, target.id);
    await services.models.markRunRunning(ctx, started.runId);
    const { contentDigest } = await candidateFor(started.runId, 'family2', familyA.familyId);
    const before = await services.catalog.detail(ctx, model.id);
    const result = await services.models.previewConfirm(
      ctx,
      model.id,
      { contentDigest, instance: { color: '#112233' } },
      before.version,
    );
    expect(result.boundItemId).toBe(itemA);
    expect(result.model.currentRevision?.contentDigest).toBe(contentDigest);
    const item = await pool.query<{ model_revision_digest: string | null; model_revision: number | null }>(
      `SELECT model_revision_digest, model_revision FROM items WHERE id = $1`,
      [itemA],
    );
    expect(item.rows[0]!.model_revision_digest).toBe(contentDigest);
    expect(item.rows[0]!.model_revision).toBeNull();
    const runView = await services.workbench.getRun(ctx, started.runId);
    expect(runView.status).toBe('succeeded');
  });

  it('等待补充要求的 run 由 continue 恢复同一执行 Run，并只创建临时桥接工作区', async () => {
    const ctx = context(actorOf(familyA));
    const model = await services.models.createModel(ctx, {
      scope: 'family',
      name: '家庭继续模型',
      category: 'storage',
    });
    const target = await services.workbench.createTarget(ctx, model.id, {
      spec: { mode: 'create', dimsCm: [8, 8, 8] },
    });
    const started = await services.workbench.startRun(ctx, model.id, target.id);
    const execution = await executionRows(started.runId);
    expect(execution.workspaceCount).toBe(0);
    await services.models.markRunRunning(ctx, started.runId);
    // 模拟 Worker 评价阻断后的等待态：生产 Run waiting_human，等待态身份写在 Run 检查点。
    await runs.markRunning(execution.executionRef);
    await uow.runSystem({ requestId: 'ml-gen-waiting' }, (tx) =>
      runs.requestHumanGate(tx, execution.executionRef, {
        reason: 'model_action',
        checkpoint: {
          stage: 'reviewing',
          workspaceStatus: 'needs_revision',
          workspaceVersion: 1,
          sourceHash: 'a'.repeat(64),
          targetSnapshotHash: 'b'.repeat(64),
          round: 0,
          irHash: null,
          workspace: {
            workspaceVersion: 1,
            source: 'const box = 1;',
            sourceHash: 'a'.repeat(64),
            compiled: null,
            imageIdentity: null,
            evaluation: null,
            conclusion: null,
          },
        },
      }),
    );
    const before = await services.workbench.getRun(ctx, started.runId);
    expect(before.waitingReason).toBe('needs_revision');
    await services.workbench.continueRun(ctx, started.runId, '把盖子做薄一点');
    const genRun = await pool.query<{ status: string; job_id: string }>(
      `SELECT status, job_id FROM runs WHERE id = $1`,
      [execution.executionRef],
    );
    expect(genRun.rows[0]!.status).toBe('running');
    const continueJob = await pool.query<{
      type: string;
      payload: { command?: string; expectedWorkspaceVersion?: number; expectedSourceHash?: string };
    }>(`SELECT type, payload FROM jobs WHERE id = $1`, [genRun.rows[0]!.job_id]);
    expect(continueJob.rows[0]).toMatchObject({ type: 'clay.continue' });
    expect(continueJob.rows[0]!.payload).toMatchObject({
      command: 'continue',
      expectedWorkspaceVersion: 1,
      expectedSourceHash: 'a'.repeat(64),
    });
    // 内容链恢复的桥接工作区：model_id 为 NULL（不引用旧 clay_models），身份来自 Run 检查点。
    const workspace = await pool.query<{
      model_id: string | null;
      status: string;
      workspace_version: number;
      source_hash: Buffer | null;
      family_id: string | null;
    }>(
      `SELECT model_id, status, workspace_version, source_hash, family_id
         FROM model_workspaces WHERE run_id = $1`,
      [execution.executionRef],
    );
    expect(workspace.rows[0]).toMatchObject({
      model_id: null,
      status: 'needs_revision',
      workspace_version: 1,
      family_id: familyA.familyId,
    });
    expect(workspace.rows[0]!.source_hash?.toString('hex')).toBe('a'.repeat(64));
  });

  it('queued run 取消同时取消执行侧任务与生产 Run，且不遗留临时工作区', async () => {
    const ctx = context(actorOf(familyA));
    const model = await services.models.createModel(ctx, {
      scope: 'family',
      name: '家庭取消模型',
      category: 'storage',
    });
    const target = await services.workbench.createTarget(ctx, model.id, {
      spec: { mode: 'create', dimsCm: [8, 8, 8] },
    });
    const started = await services.workbench.startRun(ctx, model.id, target.id);
    const execution = await executionRows(started.runId);
    const cancelling = await services.workbench.cancelRun(ctx, started.runId);
    expect(cancelling.status).toBe('cancelled');
    const executionRun = await pool.query<{ status: string }>(
      `SELECT status FROM runs WHERE id = $1`,
      [execution.executionRef],
    );
    expect(executionRun.rows[0]!.status).toBe('canceled');
    const workspaces = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM model_workspaces WHERE run_id = $1`,
      [execution.executionRef],
    );
    expect(Number(workspaces.rows[0]!.count)).toBe(0);
    const generationJob = await pool.query<{ status: string }>(
      `SELECT status FROM jobs WHERE id = $1`,
      [execution.jobId],
    );
    expect(generationJob.rows[0]!.status).toBe('canceled');
  });

  it('非法生产规格在 CreateTarget 返回 422', async () => {
    const ctx = context(actorOf(familyA));
    const model = await services.models.createModel(ctx, {
      scope: 'family',
      name: '规格校验模型',
    });
    await expect(
      services.workbench.createTarget(ctx, model.id, { spec: { mode: 'create', unknown: true } }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      services.workbench.createTarget(ctx, model.id, { spec: { mode: 'instruction' } }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('系统生成 → 审核 → 发布', () => {
  it('管理员 create→target→run→候选登记→审核通过→发布当前指针', async () => {
    const ctx = context(actorOf(familyA));
    const model = await services.models.createModel(ctx, {
      scope: 'system',
      name: '系统库收纳盒',
      description: '系统模型',
      category: 'storage',
    });
    const target = await services.workbench.createTarget(ctx, model.id, {
      spec: { mode: 'create', dimsCm: [12, 12, 12], seed: 3 },
    });
    const started = await services.workbench.startRun(ctx, model.id, target.id);
    const execution = await executionRows(started.runId);
    expect(execution.runScope).toBe('system');
    expect(execution.runFamilyId).toBeNull();
    // 系统参考/资产归属为系统（files.family_id IS NULL），候选登记必须能解析。
    await services.models.markRunRunning(ctx, started.runId);
    const { contentDigest } = await candidateFor(started.runId, 'system1', null);
    const manifest = await services.models.getManifest(ctx, model.id, contentDigest);
    expect(manifest.review?.status).toBe('pending');
    await services.models.reviewRevision(ctx, model.id, contentDigest, {
      decision: 'approved',
      expectedReviewStatus: 'pending',
    });
    const detail = await services.catalog.detail(ctx, model.id);
    const published = await services.models.publish(ctx, model.id, contentDigest, detail.version);
    expect(published.currentRevision?.contentDigest).toBe(contentDigest);
    const catalog = await services.catalog.catalog(context(actorOf(familyA, 'editor')), {
      scope: 'system',
      q: null,
      category: null,
      tag: null,
      cursor: null,
      limit: 20,
    });
    expect(catalog.page.items.some((item) => item.id === model.id)).toBe(true);
  });

  it('普通成员不能创建/审核/发布系统模型', async () => {
    const editorCtx = context(actorOf(familyA, 'editor'));
    await expect(
      services.models.createModel(editorCtx, { scope: 'system', name: '成员系统模型' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const ownerCtx = context(actorOf(familyA));
    const model = await services.models.createModel(ownerCtx, {
      scope: 'system',
      name: '系统审核权限模型',
    });
    const target = await services.workbench.createTarget(ownerCtx, model.id, {
      spec: { mode: 'create', dimsCm: [10, 10, 10] },
    });
    const started = await services.workbench.startRun(ownerCtx, model.id, target.id);
    await services.models.markRunRunning(ownerCtx, started.runId);
    const { contentDigest } = await candidateFor(started.runId, 'system2', null);
    await expect(
      services.models.reviewRevision(editorCtx, model.id, contentDigest, {
        decision: 'approved',
        expectedReviewStatus: 'pending',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const detail = await services.catalog.detail(ownerCtx, model.id);
    await expect(
      services.models.publish(editorCtx, model.id, contentDigest, detail.version),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('部署开关与成员 AI 能力', () => {
  it('成员未授予 AI 能力时 startRun 返回 403 FORBIDDEN 且不留下执行引用', async () => {
    const ctx = context(actorOf(familyB));
    const model = await services.models.createModel(ctx, {
      scope: 'family',
      name: '成员 AI 关闭模型',
    });
    const target = await services.workbench.createTarget(ctx, model.id, {
      spec: { mode: 'create', dimsCm: [6, 6, 6] },
    });
    await expect(services.workbench.startRun(ctx, model.id, target.id)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    const modelRuns = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM model_runs WHERE target_id = $1`,
      [target.id],
    );
    expect(Number(modelRuns.rows[0]!.count)).toBe(0);
  });

  it('部署关闭 AI 时 startRun fail-closed 503 NOT_READY', async () => {
    const disabled = createModelLibraryServices({
      uow,
      binding: createItemModelBindingPort(),
      assets: createMediaModelAssetPort(),
      generation: createModelLibraryGenerationPort({
        pool,
        jobs,
        runs,
        aiEnabled: false,
        generationEnabled: true,
      }),
    });
    const ctx = context(actorOf(familyA));
    const model = await disabled.models.createModel(ctx, {
      scope: 'family',
      name: 'AI 关闭模型',
    });
    const target = await disabled.workbench.createTarget(ctx, model.id, {
      spec: { mode: 'create', dimsCm: [6, 6, 6] },
    });
    await expect(disabled.workbench.startRun(ctx, model.id, target.id)).rejects.toMatchObject({
      code: 'NOT_READY',
    });
    const modelRuns = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM model_runs WHERE target_id = $1`,
      [target.id],
    );
    // 端口失败必须整体回滚：不留下 queued run。
    expect(Number(modelRuns.rows[0]!.count)).toBe(0);
  });
});
