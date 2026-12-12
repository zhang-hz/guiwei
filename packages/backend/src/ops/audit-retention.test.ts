/**
 * 审计日志保留期清理单元测试（不连接数据库）。
 *
 * 覆盖：365 天截止换算、只按 `created_at` 条件删除、单批上限收敛与参数绑定、
 * 删除行数透传/幂等复跑。
 */
import { describe, expect, it } from 'vitest';

import type { SqlExecutor } from '../db/query.js';
import {
  AUDIT_LOGS_RETENTION_BATCH_LIMIT,
  DEFAULT_AUDIT_LOGS_RETENTION_DAYS,
  auditLogsRetentionCutoff,
  deleteExpiredAuditLogsBatch,
} from './audit-retention.js';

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

describe('auditLogsRetentionCutoff', () => {
  it('默认保留 365 天（文档口径），支持覆盖', () => {
    const now = new Date('2026-12-05T00:00:00Z');
    expect(DEFAULT_AUDIT_LOGS_RETENTION_DAYS).toBe(365);
    expect(auditLogsRetentionCutoff(now)).toEqual(new Date(now.getTime() - 365 * DAY_MS));
    expect(auditLogsRetentionCutoff(now, 30)).toEqual(new Date(now.getTime() - 30 * DAY_MS));
  });
});

describe('deleteExpiredAuditLogsBatch', () => {
  it('只按 created_at 删除超期审计行（不改内容、不按 family/actor 区分）', async () => {
    const fake = fakeExecutor(2);
    const cutoff = new Date('2025-12-05T00:00:00Z');
    await expect(deleteExpiredAuditLogsBatch(fake.executor, cutoff, 100)).resolves.toBe(2);
    const call = fake.calls[0]!;
    expect(call.sql).toContain('DELETE FROM audit_logs');
    expect(call.sql).toContain('created_at < $1');
    expect(call.sql).not.toContain('family_id');
    expect(call.values[0]).toEqual(cutoff);
    expect(call.values[1]).toBe(100);
  });

  it('单批上限收敛到 1..5000，非法 limit 用默认值', async () => {
    const cutoff = new Date('2025-12-05T00:00:00Z');
    const cases: Array<{ limit: number; expected: number }> = [
      { limit: 0, expected: AUDIT_LOGS_RETENTION_BATCH_LIMIT },
      { limit: -1, expected: AUDIT_LOGS_RETENTION_BATCH_LIMIT },
      { limit: 8_000, expected: 5_000 },
      { limit: 3.7, expected: 3 },
    ];
    for (const item of cases) {
      const fake = fakeExecutor();
      await deleteExpiredAuditLogsBatch(fake.executor, cutoff, item.limit);
      expect(fake.calls[0]!.values[1]).toBe(item.expected);
    }
  });

  it('删除数量来自执行器 rowCount；无删除行时返回 0（幂等复跑）', async () => {
    const cutoff = new Date('2025-12-05T00:00:00Z');
    await expect(deleteExpiredAuditLogsBatch(fakeExecutor(0).executor, cutoff, 10)).resolves.toBe(0);
    await expect(deleteExpiredAuditLogsBatch(fakeExecutor(9).executor, cutoff, 10)).resolves.toBe(9);
  });
});
