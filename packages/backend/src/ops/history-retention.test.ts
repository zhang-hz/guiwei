/**
 * 历史记录保留期清理单元测试（不连接数据库）。
 *
 * 覆盖：白名单与各表保留期（365 天；purged 文件行 90 天）、借还记录只删已归还、
 * purged 文件行要求 `state='deleted'` + `meta.purged=true` + 无 `file_refs` 引用、
 * 表名不在白名单时抛错、单批上限收敛与删除行数透传。
 */
import { describe, expect, it } from 'vitest';

import type { SqlExecutor } from '../db/query.js';
import {
  HISTORY_RETENTION_DAYS,
  HISTORY_RETENTION_TABLES,
  HISTORY_RETENTION_BATCH_LIMIT,
  deleteExpiredHistoryBatch,
  historyRetentionCutoff,
} from './history-retention.js';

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

describe('历史保留期口径', () => {
  it('白名单 = 移动/流水/借还/AI 用量/purged 文件行；保留期 365 天，文件行 90 天', () => {
    expect([...HISTORY_RETENTION_TABLES]).toEqual([
      'item_moves',
      'stock_logs',
      'borrow_records',
      'ai_usage',
      'files',
    ]);
    expect(HISTORY_RETENTION_DAYS).toEqual({
      item_moves: 365,
      stock_logs: 365,
      borrow_records: 365,
      ai_usage: 365,
      files: 90,
    });
  });

  it('截止时刻按表保留期换算', () => {
    const now = new Date('2026-12-05T00:00:00Z');
    for (const table of ['item_moves', 'stock_logs', 'borrow_records', 'ai_usage'] as const) {
      expect(historyRetentionCutoff(now, table)).toEqual(new Date(now.getTime() - 365 * DAY_MS));
    }
    expect(historyRetentionCutoff(now, 'files')).toEqual(new Date(now.getTime() - 90 * DAY_MS));
  });
});

describe('deleteExpiredHistoryBatch', () => {
  it('item_moves/stock_logs/ai_usage 按 created_at 分批删除', async () => {
    const cutoff = new Date('2025-12-05T00:00:00Z');
    for (const table of ['item_moves', 'stock_logs', 'ai_usage'] as const) {
      const fake = fakeExecutor(2);
      await expect(deleteExpiredHistoryBatch(fake.executor, table, cutoff, 50)).resolves.toBe(2);
      const call = fake.calls[0]!;
      expect(call.sql).toContain(`DELETE FROM ${table}`);
      expect(call.sql).toContain('created_at < $1');
      expect(call.values[0]).toEqual(cutoff);
      expect(call.values[1]).toBe(50);
    }
  });

  it('borrow_records 只删已归还记录（returned_at 非空）；未归还活记录永不满足条件', async () => {
    const fake = fakeExecutor(1);
    const cutoff = new Date('2025-12-05T00:00:00Z');
    await expect(deleteExpiredHistoryBatch(fake.executor, 'borrow_records', cutoff, 20)).resolves.toBe(1);
    const call = fake.calls[0]!;
    expect(call.sql).toContain('DELETE FROM borrow_records');
    expect(call.sql).toContain('returned_at IS NOT NULL AND returned_at < $1');
    expect(call.sql).not.toContain('out_at < $1');
  });

  it('files 只删已物理回收（purged）且无引用的元数据行', async () => {
    const fake = fakeExecutor(1);
    const cutoff = new Date('2026-09-05T00:00:00Z');
    await expect(deleteExpiredHistoryBatch(fake.executor, 'files', cutoff, 20)).resolves.toBe(1);
    const call = fake.calls[0]!;
    expect(call.sql).toContain('DELETE FROM files');
    expect(call.sql).toContain("f.state = 'deleted'");
    expect(call.sql).toContain("f.meta ->> 'purged'");
    expect(call.sql).toContain('NOT EXISTS (SELECT 1 FROM file_refs r WHERE r.file_id = f.id)');
    expect(call.values[0]).toEqual(cutoff);
  });

  it('白名单外/未知表名抛错（不执行任意 SQL）', async () => {
    const fake = fakeExecutor();
    await expect(
      deleteExpiredHistoryBatch(fake.executor, 'item_events' as never, new Date(), 10),
    ).rejects.toThrow(/不是历史保留白名单表/u);
    expect(fake.calls).toHaveLength(0);
  });

  it('单批上限收敛到 1..5000，非法 limit 用默认值', async () => {
    const cutoff = new Date('2025-12-05T00:00:00Z');
    const cases: Array<{ limit: number; expected: number }> = [
      { limit: 0, expected: HISTORY_RETENTION_BATCH_LIMIT },
      { limit: -2, expected: HISTORY_RETENTION_BATCH_LIMIT },
      { limit: 99_999, expected: 5_000 },
      { limit: 4.9, expected: 4 },
    ];
    for (const item of cases) {
      const fake = fakeExecutor();
      await deleteExpiredHistoryBatch(fake.executor, 'ai_usage', cutoff, item.limit);
      expect(fake.calls[0]!.values[1]).toBe(item.expected);
    }
  });

  it('无删除行返回 0（幂等复跑）', async () => {
    const cutoff = new Date('2025-12-05T00:00:00Z');
    await expect(deleteExpiredHistoryBatch(fakeExecutor(0).executor, 'item_moves', cutoff, 10)).resolves.toBe(0);
  });
});
