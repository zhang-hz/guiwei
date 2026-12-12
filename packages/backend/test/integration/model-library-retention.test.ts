/**
 * 模型库工作台终态清理集成测试（真实数据库，独立 schema）。
 *
 * 覆盖（ML-DB-17）：
 * - 终态 run 90 天：超期删除、未超期保留、非终态保留；删除前置空 revision 的
 *   `registered_by_run_id`，revision 内容与当前指针不变；
 * - 终态 target 30 天：超期删除并先删其 run；未超期与非终态 target 保留；
 * - 终态 batch 30 天：超期删除并把仍存在 target 的 `batch_id` 置空；非终态 batch 保留；
 * - 三批清理均幂等（重复执行删除 0 行）。
 *
 * 隔离：使用 `guiwei_test` 库并在用例前重建 `public` schema；测试串行执行。
 * 不执行测试（由 test owner 经 `ops test` 串行运行）。
 */
import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { SqlExecutor } from '../../src/db/query';
import {
  deleteTerminalModelBatchesBatch,
  deleteTerminalModelRunsBatch,
  deleteTerminalModelTargetsBatch,
  modelLibraryRetentionCutoffs,
} from '../../src/ops/model-library-retention';
import {
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
  type FamilyFixture,
} from '../support/database-fixture';

const DAY_MS = 24 * 60 * 60 * 1_000;
/** 固定判定基准时刻（与种子数据的相对时间一致）。 */
const NOW = new Date('2026-12-12T00:00:00.000Z');
const CUTOFFS = modelLibraryRetentionCutoffs(NOW);

let pool: Pool;
let family: FamilyFixture;
let executor: SqlExecutor;

/** 相对基准时刻的日期。 */
function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * DAY_MS);
}

/** 构造合法 `sha256:` 摘要（种子决定内容）。 */
function digest(seed: string): string {
  return `sha256:${Buffer.from(seed.repeat(32)).toString('hex').slice(0, 64)}`;
}

/** 插入模型。 */
async function insertModel(name: string): Promise<string> {
  const modelId = randomUUID();
  await pool.query(
    `INSERT INTO models (id, scope, family_id, name, version, created_by)
     VALUES ($1, 'family', $2, $3, 1, $4)`,
    [modelId, family.familyId, name, family.userId],
  );
  return modelId;
}

/** 插入 target（时间列显式指定）。 */
async function insertTarget(input: {
  readonly modelId: string;
  readonly status: 'queued' | 'running' | 'review_pending' | 'done' | 'failed' | 'cancelled';
  readonly updatedAt: Date;
  readonly batchId?: string | null;
}): Promise<string> {
  const targetId = randomUUID();
  await pool.query(
    `INSERT INTO model_targets (id, model_id, batch_id, spec, status, created_by, created_at, updated_at)
     VALUES ($1, $2, $3, '{"mode":"create"}'::jsonb, $4, $5, $6, $6)`,
    [targetId, input.modelId, input.batchId ?? null, input.status, family.userId, input.updatedAt],
  );
  return targetId;
}

/** 插入 run（终态必须写 finished_at，符合 CHECK）。 */
async function insertRun(input: {
  readonly targetId: string;
  readonly status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  readonly finishedAt: Date | null;
  readonly createdAt: Date;
}): Promise<string> {
  const runId = randomUUID();
  await pool.query(
    `INSERT INTO model_runs (id, target_id, status, content_digest, created_by, created_at, finished_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      runId,
      input.targetId,
      input.status,
      input.status === 'succeeded' ? digest(`run-${runId}`) : null,
      family.userId,
      input.createdAt,
      input.finishedAt,
    ],
  );
  return runId;
}

/** 插入 revision（可绑定 registered_by_run_id；资产清单满足 IR 约束）。 */
async function insertRevision(input: {
  readonly modelId: string;
  readonly registeredByRunId: string | null;
}): Promise<string> {
  const contentDigest = digest(`rev-${input.modelId}`);
  const irDigest = digest(`ir-${input.modelId}`);
  await pool.query(
    `INSERT INTO model_revisions (
       model_id, content_digest, runtime_profile, source_digest, source_ref, ir_asset_digest,
       assets, version_vector, measurements, evaluation, review_status, reviewed_at, registered_by_run_id)
     VALUES ($1, $2, 'clay-runtime/4', NULL, NULL, $3, $4::jsonb, '{"ir":"2"}'::jsonb,
             '{}'::jsonb, '{}'::jsonb, 'approved', now(), $5)`,
    [
      input.modelId,
      contentDigest,
      irDigest,
      JSON.stringify([{ digest: irDigest, role: 'ir', ordinal: 0, sizeBytes: 16, mime: 'application/json' }]),
      input.registeredByRunId,
    ],
  );
  return contentDigest;
}

/** 插入 batch（时间列显式指定）。 */
async function insertBatch(input: {
  readonly status: 'open' | 'running' | 'done' | 'failed' | 'cancelled';
  readonly updatedAt: Date;
}): Promise<string> {
  const batchId = randomUUID();
  await pool.query(
    `INSERT INTO model_batches (id, name, status, created_by, created_at, updated_at)
     VALUES ($1, '清理测试批次', $2, $3, $4, $4)`,
    [batchId, input.status, family.userId, input.updatedAt],
  );
  return batchId;
}

/** 读取 revision 的 `registered_by_run_id` 与是否存在。 */
async function revisionState(contentDigest: string): Promise<{
  readonly exists: boolean;
  readonly registeredByRunId: string | null;
}> {
  const result = await pool.query<{ registered_by_run_id: string | null }>(
    `SELECT registered_by_run_id FROM model_revisions WHERE content_digest = $1`,
    [contentDigest],
  );
  const row = result.rows[0];
  return {
    exists: row !== undefined,
    registeredByRunId: row?.registered_by_run_id ?? null,
  };
}

/** 行是否存在。 */
async function exists(table: 'model_runs' | 'model_targets' | 'model_batches', id: string): Promise<boolean> {
  const result = await pool.query(`SELECT 1 FROM ${table} WHERE id = $1`, [id]);
  return (result.rowCount ?? 0) > 0;
}

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  executor = { query: pool.query.bind(pool) } as unknown as SqlExecutor;
  family = await createFamilyFixture(pool);
});

beforeEach(async () => {
  // 每个用例独立工作台数据：删除模型级联 revision/target/run；batch 无模型 FK，单独清空。
  await pool.query('DELETE FROM model_batches');
  await pool.query('DELETE FROM models');
});

afterAll(async () => {
  await closeTestPool(pool);
});

describe('模型库工作台终态清理', () => {
  it('终态 run 90 天：清引用后删除，revision 保留；未超期与非终态 run 保留', async () => {
    const modelId = await insertModel('run 清理');
    const oldTarget = await insertTarget({
      modelId,
      status: 'done',
      updatedAt: daysAgo(40),
    });
    const expiredRun = await insertRun({
      targetId: oldTarget,
      status: 'succeeded',
      finishedAt: daysAgo(91),
      createdAt: daysAgo(100),
    });
    const keptRunTarget = await insertTarget({
      modelId,
      status: 'done',
      updatedAt: daysAgo(40),
    });
    const keptRun = await insertRun({
      targetId: keptRunTarget,
      status: 'failed',
      finishedAt: daysAgo(89),
      createdAt: daysAgo(100),
    });
    const runningTarget = await insertTarget({
      modelId,
      status: 'running',
      updatedAt: daysAgo(200),
    });
    const runningRun = await insertRun({
      targetId: runningTarget,
      status: 'running',
      finishedAt: null,
      createdAt: daysAgo(200),
    });
    const revisionDigest = await insertRevision({
      modelId,
      registeredByRunId: expiredRun,
    });

    expect(await deleteTerminalModelRunsBatch(executor, CUTOFFS.runsBefore, 100)).toBe(1);
    expect(await exists('model_runs', expiredRun)).toBe(false);
    expect(await exists('model_runs', keptRun)).toBe(true);
    expect(await exists('model_runs', runningRun)).toBe(true);
    expect(await revisionState(revisionDigest)).toEqual({
      exists: true,
      registeredByRunId: null,
    });
    // 幂等：重复执行删除 0 行。
    expect(await deleteTerminalModelRunsBatch(executor, CUTOFFS.runsBefore, 100)).toBe(0);
  });

  it('终态 target 30 天：先删其 run 再删 target；未超期与非终态 target 保留', async () => {
    const modelId = await insertModel('target 清理');
    const expiredTarget = await insertTarget({
      modelId,
      status: 'done',
      updatedAt: daysAgo(31),
    });
    const expiredTargetRun = await insertRun({
      targetId: expiredTarget,
      status: 'succeeded',
      finishedAt: daysAgo(31),
      createdAt: daysAgo(40),
    });
    const expiredRevision = await insertRevision({
      modelId,
      registeredByRunId: expiredTargetRun,
    });
    const freshTarget = await insertTarget({
      modelId,
      status: 'cancelled',
      updatedAt: daysAgo(1),
    });
    const activeTarget = await insertTarget({
      modelId,
      status: 'review_pending',
      updatedAt: daysAgo(200),
    });

    expect(await deleteTerminalModelTargetsBatch(executor, CUTOFFS.workbenchBefore, 100)).toBe(1);
    expect(await exists('model_runs', expiredTargetRun)).toBe(false);
    expect(await exists('model_targets', expiredTarget)).toBe(false);
    expect(await exists('model_targets', freshTarget)).toBe(true);
    expect(await exists('model_targets', activeTarget)).toBe(true);
    expect(await revisionState(expiredRevision)).toEqual({
      exists: true,
      registeredByRunId: null,
    });
    expect(await deleteTerminalModelTargetsBatch(executor, CUTOFFS.workbenchBefore, 100)).toBe(0);
  });

  it('终态 batch 30 天：删除前只置空 target.batch_id，不删 target；非终态 batch 保留', async () => {
    const modelId = await insertModel('batch 清理');
    const expiredBatch = await insertBatch({ status: 'done', updatedAt: daysAgo(31) });
    const keptTarget = await insertTarget({
      modelId,
      status: 'done',
      updatedAt: daysAgo(1),
      batchId: expiredBatch,
    });
    const freshBatch = await insertBatch({ status: 'cancelled', updatedAt: daysAgo(1) });
    const openBatch = await insertBatch({ status: 'open', updatedAt: daysAgo(200) });

    expect(await deleteTerminalModelBatchesBatch(executor, CUTOFFS.workbenchBefore, 100)).toBe(1);
    expect(await exists('model_batches', expiredBatch)).toBe(false);
    expect(await exists('model_batches', freshBatch)).toBe(true);
    expect(await exists('model_batches', openBatch)).toBe(true);
    expect(await exists('model_targets', keptTarget)).toBe(true);
    const targetRow = await pool.query<{ batch_id: string | null }>(
      `SELECT batch_id FROM model_targets WHERE id = $1`,
      [keptTarget],
    );
    expect(targetRow.rows[0]?.batch_id).toBeNull();
    expect(await deleteTerminalModelBatchesBatch(executor, CUTOFFS.workbenchBefore, 100)).toBe(0);
  });
});
