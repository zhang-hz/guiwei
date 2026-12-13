/**
 * 模型库工作台终态清理单元测试（不连接数据库）。
 *
 * 覆盖：终态 run 90 天 / target 与 batch 30 天截止换算、只删终态行、清 run 前置空
 * `model_revisions.registered_by_run_id`、清 target 先删 run、清 batch 先置空 `target.batch_id`、
 * 单批上限收敛与删除行数透传。
 */
import { describe, expect, it } from 'vitest';

import type { SqlExecutor } from '../db/query.js';
import {
  DEFAULT_MODEL_RUN_RETENTION_DAYS,
  DEFAULT_MODEL_WORKBENCH_RETENTION_DAYS,
  MODEL_BATCH_TERMINAL_STATES,
  MODEL_LIBRARY_RETENTION_BATCH_LIMIT,
  MODEL_RUN_TERMINAL_STATES,
  MODEL_TARGET_TERMINAL_STATES,
  deleteTerminalModelBatchesBatch,
  deleteTerminalModelRunsBatch,
  deleteTerminalModelTargetsBatch,
  modelLibraryRetentionCutoffs,
} from './model-library-retention.js';

const DAY_MS = 24 * 60 * 60 * 1_000;

/** 记录 SQL 与参数的假执行器。 */
function fakeExecutor(rowCount = 0): {
  readonly executor: SqlExecutor;
  readonly calls: Array<{ sql: string; values: readonly unknown[] }>;
} {
  const calls: Array<{ sql: string; values: readonly unknown[] }> = [];
  const executor: SqlExecutor = {
    async query(sql, values) {
      calls.push({ sql, values: values ?? [] });
      return { rows: [], rowCount, command: 'DELETE', oid: 0, fields: [] };
    },
  };
  return { executor, calls };
}

describe('modelLibraryRetentionCutoffs', () => {
  it('终态 run 90 天、target/batch 30 天（设计 §6.2 默认口径）', () => {
    const now = new Date('2026-12-12T00:00:00Z');
    expect(DEFAULT_MODEL_RUN_RETENTION_DAYS).toBe(90);
    expect(DEFAULT_MODEL_WORKBENCH_RETENTION_DAYS).toBe(30);
    const cutoffs = modelLibraryRetentionCutoffs(now);
    expect(cutoffs.runsBefore).toEqual(new Date(now.getTime() - 90 * DAY_MS));
    expect(cutoffs.workbenchBefore).toEqual(new Date(now.getTime() - 30 * DAY_MS));
  });

  it('支持覆盖保留期（测试/演练边界）', () => {
    const now = new Date('2026-12-12T00:00:00Z');
    const cutoffs = modelLibraryRetentionCutoffs(now, { runDays: 7, workbenchDays: 1 });
    expect(cutoffs.runsBefore).toEqual(new Date(now.getTime() - 7 * DAY_MS));
    expect(cutoffs.workbenchBefore).toEqual(new Date(now.getTime() - 1 * DAY_MS));
  });
});

describe('deleteTerminalModelRunsBatch', () => {
  it('只删终态 run 且按 finished_at 判定，并在删除前清空 revision.registered_by_run_id', async () => {
    const fake = fakeExecutor(2);
    const cutoff = new Date('2026-09-13T00:00:00Z');
    await expect(deleteTerminalModelRunsBatch(fake.executor, cutoff, 100)).resolves.toBe(2);
    const call = fake.calls[0]!;
    expect(call.sql).toContain('FROM model_runs');
    expect(call.sql).toContain('finished_at < $1');
    expect(call.sql).toContain('UPDATE model_revisions rev');
    expect(call.sql).toContain('SET registered_by_run_id = NULL');
    // 置空 revision 引用的写语句必须先于删除 run（同一语句内的执行顺序）。
    expect(call.sql.indexOf('SET registered_by_run_id = NULL')).toBeLessThan(
      call.sql.indexOf('DELETE FROM model_runs'),
    );
    for (const state of MODEL_RUN_TERMINAL_STATES) {
      expect(call.sql).toContain(`'${state}'`);
    }
    for (const state of ['queued', 'running']) {
      expect(call.sql).not.toContain(`'${state}'`);
    }
    expect(call.values[0]).toEqual(cutoff);
    expect(call.values[1]).toBe(100);
  });

  it('单批上限收敛到 1..5000，非法 limit 用默认值', async () => {
    const cutoff = new Date('2026-09-13T00:00:00Z');
    const cases: Array<{ limit: number; expected: number }> = [
      { limit: 0, expected: MODEL_LIBRARY_RETENTION_BATCH_LIMIT },
      { limit: -3, expected: MODEL_LIBRARY_RETENTION_BATCH_LIMIT },
      { limit: 7_000, expected: 5_000 },
      { limit: 1.9, expected: 1 },
    ];
    for (const item of cases) {
      const fake = fakeExecutor(0);
      await deleteTerminalModelRunsBatch(fake.executor, cutoff, item.limit);
      expect(fake.calls[0]?.values[1]).toBe(item.expected);
    }
  });
});

describe('deleteTerminalModelTargetsBatch', () => {
  it('只删终态 target 且按 updated_at 判定；删除 target 前先删其 run 并清 revision 引用', async () => {
    const fake = fakeExecutor(3);
    const cutoff = new Date('2026-11-12T00:00:00Z');
    await expect(deleteTerminalModelTargetsBatch(fake.executor, cutoff, 50)).resolves.toBe(3);
    const call = fake.calls[0]!;
    expect(call.sql).toContain('FROM model_targets');
    expect(call.sql).toContain('updated_at < $1');
    for (const state of MODEL_TARGET_TERMINAL_STATES) {
      expect(call.sql).toContain(`'${state}'`);
    }
    for (const state of ['queued', 'running', 'review_pending']) {
      expect(call.sql).not.toContain(`'${state}'`);
    }
    expect(call.sql.indexOf('DELETE FROM model_runs')).toBeLessThan(
      call.sql.indexOf('DELETE FROM model_targets'),
    );
    expect(call.sql).toContain('SET registered_by_run_id = NULL');
    expect(call.values[0]).toEqual(cutoff);
    expect(call.values[1]).toBe(50);
  });
});

describe('deleteTerminalModelBatchesBatch', () => {
  it('只删终态 batch 且按 updated_at 判定；删除前只置空 target.batch_id（不删 target）', async () => {
    const fake = fakeExecutor(4);
    const cutoff = new Date('2026-11-12T00:00:00Z');
    await expect(deleteTerminalModelBatchesBatch(fake.executor, cutoff, 20)).resolves.toBe(4);
    const call = fake.calls[0]!;
    expect(call.sql).toContain('FROM model_batches');
    expect(call.sql).toContain('updated_at < $1');
    expect(call.sql).toContain('UPDATE model_targets');
    expect(call.sql).toContain('SET batch_id = NULL');
    expect(call.sql).not.toContain('DELETE FROM model_targets');
    for (const state of MODEL_BATCH_TERMINAL_STATES) {
      expect(call.sql).toContain(`'${state}'`);
    }
    for (const state of ['open', 'running']) {
      expect(call.sql).not.toContain(`'${state}'`);
    }
    expect(call.sql.indexOf('SET batch_id = NULL')).toBeLessThan(
      call.sql.indexOf('DELETE FROM model_batches'),
    );
    expect(call.values[0]).toEqual(cutoff);
    expect(call.values[1]).toBe(20);
  });
});
