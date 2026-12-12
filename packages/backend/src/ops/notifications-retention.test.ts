/**
 * 通知保留期清理单元测试（不连接数据库）。
 *
 * 覆盖：已读/未读保留期换算（90/180 天）、已读按 `COALESCE(read_at, created_at)` 判定、
 * 未读只按 `created_at` 判定（不误删未读）、单批上限收敛与参数绑定、删除行数透传/幂等复跑。
 */
import { describe, expect, it } from 'vitest';

import type { SqlExecutor } from '../db/query.js';
import {
  DEFAULT_NOTIFICATIONS_READ_RETENTION_DAYS,
  DEFAULT_NOTIFICATIONS_UNREAD_RETENTION_DAYS,
  NOTIFICATIONS_RETENTION_BATCH_LIMIT,
  deleteExpiredNotificationsBatch,
  notificationRetentionCutoffs,
} from './notifications-retention.js';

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

describe('notificationRetentionCutoffs', () => {
  it('已读 90 天、未读 180 天（文档默认口径）', () => {
    const now = new Date('2026-12-05T00:00:00Z');
    const cutoffs = notificationRetentionCutoffs(now);
    expect(DEFAULT_NOTIFICATIONS_READ_RETENTION_DAYS).toBe(90);
    expect(DEFAULT_NOTIFICATIONS_UNREAD_RETENTION_DAYS).toBe(180);
    expect(cutoffs.readBefore).toEqual(new Date(now.getTime() - 90 * DAY_MS));
    expect(cutoffs.unreadBefore).toEqual(new Date(now.getTime() - 180 * DAY_MS));
  });

  it('支持覆盖保留期（测试/部署演练边界）', () => {
    const now = new Date('2026-12-05T00:00:00Z');
    const cutoffs = notificationRetentionCutoffs(now, { readDays: 1, unreadDays: 2 });
    expect(cutoffs.readBefore).toEqual(new Date(now.getTime() - 1 * DAY_MS));
    expect(cutoffs.unreadBefore).toEqual(new Date(now.getTime() - 2 * DAY_MS));
  });
});

describe('deleteExpiredNotificationsBatch', () => {
  it('只删除超保留期的已读/未读行：条件区分 read_at 与 created_at，未读不早于 180 天', async () => {
    const fake = fakeExecutor(3);
    const now = new Date('2026-12-05T00:00:00Z');
    const cutoffs = notificationRetentionCutoffs(now);
    await expect(deleteExpiredNotificationsBatch(fake.executor, cutoffs, 200)).resolves.toBe(3);
    const call = fake.calls[0]!;
    expect(call.sql).toContain('DELETE FROM notifications');
    expect(call.sql).toContain("state IN ('read', 'dismissed', 'handled')");
    expect(call.sql).toContain('COALESCE(read_at, created_at) < $1');
    expect(call.sql).toContain("state = 'unread' AND created_at < $2");
    expect(call.values[0]).toEqual(cutoffs.readBefore);
    expect(call.values[1]).toEqual(cutoffs.unreadBefore);
    expect(call.values[2]).toBe(200);
  });

  it('单批上限收敛到 1..5000，非法 limit 用默认值', async () => {
    const now = new Date('2026-12-05T00:00:00Z');
    const cutoffs = notificationRetentionCutoffs(now);
    const cases: Array<{ limit: number; expected: number }> = [
      { limit: 0, expected: NOTIFICATIONS_RETENTION_BATCH_LIMIT },
      { limit: -5, expected: NOTIFICATIONS_RETENTION_BATCH_LIMIT },
      { limit: 9_999, expected: 5_000 },
      { limit: 2.9, expected: 2 },
    ];
    for (const item of cases) {
      const fake = fakeExecutor();
      await deleteExpiredNotificationsBatch(fake.executor, cutoffs, item.limit);
      expect(fake.calls[0]!.values[2]).toBe(item.expected);
    }
  });

  it('删除数量来自执行器 rowCount；无删除行时返回 0（幂等复跑）', async () => {
    const cutoffs = notificationRetentionCutoffs(new Date('2026-12-05T00:00:00Z'));
    await expect(deleteExpiredNotificationsBatch(fakeExecutor(0).executor, cutoffs, 10)).resolves.toBe(0);
    await expect(deleteExpiredNotificationsBatch(fakeExecutor(7).executor, cutoffs, 10)).resolves.toBe(7);
  });
});
