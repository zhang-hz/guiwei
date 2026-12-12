/**
 * 客户端渲染保留期清理单元测试（不连接数据库）。
 *
 * 覆盖：终态任务 30 天/离线客户端 7 天截止换算、只删终态任务（在途 queued/claimed 不在条件内）、
 * 只删 offline 客户端、单批上限收敛与删除行数透传。
 */
import { describe, expect, it } from 'vitest';

import type { SqlExecutor } from '../db/query.js';
import {
  DEFAULT_RENDER_CLIENT_RETENTION_DAYS,
  DEFAULT_RENDER_TASK_RETENTION_DAYS,
  RENDER_RETENTION_BATCH_LIMIT,
  RENDER_TASK_TERMINAL_STATES,
  deleteOfflineRenderClientsBatch,
  deleteTerminalRenderTasksBatch,
  renderRetentionCutoffs,
} from './render-retention.js';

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

describe('renderRetentionCutoffs', () => {
  it('终态任务 30 天、离线客户端 7 天（文档默认口径）', () => {
    const now = new Date('2026-12-05T00:00:00Z');
    expect(DEFAULT_RENDER_TASK_RETENTION_DAYS).toBe(30);
    expect(DEFAULT_RENDER_CLIENT_RETENTION_DAYS).toBe(7);
    const cutoffs = renderRetentionCutoffs(now);
    expect(cutoffs.tasksBefore).toEqual(new Date(now.getTime() - 30 * DAY_MS));
    expect(cutoffs.clientsBefore).toEqual(new Date(now.getTime() - 7 * DAY_MS));
  });

  it('支持覆盖保留期（测试/演练边界）', () => {
    const now = new Date('2026-12-05T00:00:00Z');
    const cutoffs = renderRetentionCutoffs(now, { taskDays: 1, clientDays: 2 });
    expect(cutoffs.tasksBefore).toEqual(new Date(now.getTime() - 1 * DAY_MS));
    expect(cutoffs.clientsBefore).toEqual(new Date(now.getTime() - 2 * DAY_MS));
  });
});

describe('deleteTerminalRenderTasksBatch', () => {
  it('只删终态任务且按 COALESCE(completed_at, updated_at) 判定；在途状态不在删除条件内', async () => {
    const fake = fakeExecutor(2);
    const cutoff = new Date('2026-11-05T00:00:00Z');
    await expect(deleteTerminalRenderTasksBatch(fake.executor, cutoff, 100)).resolves.toBe(2);
    const call = fake.calls[0]!;
    expect(call.sql).toContain('DELETE FROM clay_render_tasks');
    expect(call.sql).toContain('COALESCE(completed_at, updated_at) < $1');
    for (const state of RENDER_TASK_TERMINAL_STATES) {
      expect(call.sql).toContain(`'${state}'`);
    }
    expect(call.sql).not.toContain("'queued'");
    expect(call.sql).not.toContain("'claimed'");
    expect(call.values[0]).toEqual(cutoff);
    expect(call.values[1]).toBe(100);
  });

  it('单批上限收敛到 1..5000，非法 limit 用默认值', async () => {
    const cutoff = new Date('2026-11-05T00:00:00Z');
    const cases: Array<{ limit: number; expected: number }> = [
      { limit: 0, expected: RENDER_RETENTION_BATCH_LIMIT },
      { limit: -3, expected: RENDER_RETENTION_BATCH_LIMIT },
      { limit: 7_000, expected: 5_000 },
      { limit: 1.9, expected: 1 },
    ];
    for (const item of cases) {
      const fake = fakeExecutor();
      await deleteTerminalRenderTasksBatch(fake.executor, cutoff, item.limit);
      expect(fake.calls[0]!.values[1]).toBe(item.expected);
    }
  });
});

describe('deleteOfflineRenderClientsBatch', () => {
  it('只删 offline 客户端且按 updated_at 判定（online/draining 不满足条件）', async () => {
    const fake = fakeExecutor(4);
    const cutoff = new Date('2026-11-28T00:00:00Z');
    await expect(deleteOfflineRenderClientsBatch(fake.executor, cutoff, 50)).resolves.toBe(4);
    const call = fake.calls[0]!;
    expect(call.sql).toContain('DELETE FROM clay_render_clients');
    expect(call.sql).toContain("state = 'offline' AND updated_at < $1");
    expect(call.sql).not.toContain("'online'");
    expect(call.values[0]).toEqual(cutoff);
    expect(call.values[1]).toBe(50);
  });

  it('无删除行返回 0（幂等复跑）', async () => {
    await expect(
      deleteOfflineRenderClientsBatch(fakeExecutor(0).executor, new Date('2026-11-28T00:00:00Z'), 10),
    ).resolves.toBe(0);
  });
});
