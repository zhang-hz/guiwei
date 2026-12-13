/**
 * 有界数据分批清理的单元测试（不连接数据库）。
 *
 * 覆盖：白名单拒绝任意表名、按表宽限计算截止时刻（会话类 1 天、缓存即时、邀请终态 30 天、
 * 账号恢复授权过期后 30 天）、单批上限收敛与参数绑定、删除行数透传、幂等/可重试语义依赖
 * 的 `expires_at` 条件。
 */
import { describe, expect, it } from 'vitest';

import type { SqlExecutor } from '../db/query.js';
import {
  LIFECYCLE_EXPIRED_TABLES,
  deleteExpiredLifecycleBatch,
} from './lifecycle-retention.js';

/** 记录 SQL 与参数的假执行器。 */
function fakeExecutor(rowCount = 3): {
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

/** 各表保留宽限（天）：与 `GRACE_DAYS` 的契约口径一致（缓存即时、邀请/恢复授权 30 天）。 */
const GRACE_DAYS_BY_TABLE: Readonly<Record<string, number>> = {
  auth_challenges: 1,
  sessions: 1,
  upload_sessions: 1,
  catalog_lookup_cache: 0,
  ai_cache: 0,
  invitations: 30,
  account_recovery_grants: 30,
};

describe('有界数据分批清理', () => {
  it('会话/挑战/上传会话按 1 天宽限，缓存按到期时刻即删，邀请/恢复授权保留 30 天', async () => {
    const reference = new Date('2026-11-28T00:00:00Z');
    for (const table of LIFECYCLE_EXPIRED_TABLES) {
      const fake = fakeExecutor(1);
      const deleted = await deleteExpiredLifecycleBatch(fake.executor, table, reference, 500);
      expect(deleted).toBe(1);
      const call = fake.calls[0]!;
      expect(call.sql).toContain(`DELETE FROM ${table}`);
      expect(call.sql).toContain('expires_at < $1');
      const graceDays = GRACE_DAYS_BY_TABLE[table];
      expect(graceDays, `${table} 缺少宽限契约`).toBeDefined();
      const expectedCutoff = new Date(
        reference.getTime() - graceDays! * 24 * 60 * 60 * 1_000,
      );
      expect(call.values[0]).toEqual(expectedCutoff);
      expect(call.values[1]).toBe(500);
    }
  });

  it('邀请清理只按 expires_at 条件删除：pending 且未过期的行不满足条件（幂等复跑）', async () => {
    const reference = new Date('2026-12-05T00:00:00Z');
    const fake = fakeExecutor(0);
    // 复跑 0 行：已删除的行不再满足条件。
    await expect(
      deleteExpiredLifecycleBatch(fake.executor, 'invitations', reference, 100),
    ).resolves.toBe(0);
    expect(fake.calls[0]!.sql).toContain('DELETE FROM invitations');
    // 截止 = 基准 - 30 天：恰好 30 天前到期的行仍保留，超过 30 天才物理删除。
    expect(fake.calls[0]!.values[0]).toEqual(new Date('2026-11-05T00:00:00Z'));
  });

  it('账号恢复授权过期后按 30 天宽限删除（未过期/已使用但未到期行保留）', async () => {
    const reference = new Date('2026-12-05T00:00:00Z');
    const fake = fakeExecutor(2);
    await expect(
      deleteExpiredLifecycleBatch(fake.executor, 'account_recovery_grants', reference, 100),
    ).resolves.toBe(2);
    expect(fake.calls[0]!.sql).toContain('DELETE FROM account_recovery_grants');
    expect(fake.calls[0]!.sql).toContain('expires_at < $1');
    // 截止 = 基准 - 30 天：过期未满 30 天（含已使用）的授权仍保留，便于审计追溯。
    expect(fake.calls[0]!.values[0]).toEqual(new Date('2026-11-05T00:00:00Z'));
  });

  it('单批上限收敛到 1..5000，非法 limit 用默认值', async () => {
    const reference = new Date('2026-11-28T00:00:00Z');
    const cases: Array<{ limit: number; expect: number }> = [
      { limit: 0, expect: 500 },
      { limit: -5, expect: 500 },
      { limit: 99_999, expect: 5000 },
      { limit: 2.9, expect: 2 },
    ];
    for (const item of cases) {
      const fake = fakeExecutor(0);
      await deleteExpiredLifecycleBatch(fake.executor, 'sessions', reference, item.limit);
      expect(fake.calls[0]!.values[1]).toBe(item.expect);
    }
  });

  it('白名单外的表名抛错（不接受调用方任意 SQL 片段）', async () => {
    const fake = fakeExecutor(0);
    await expect(
      deleteExpiredLifecycleBatch(fake.executor, 'audit_logs' as never, new Date(), 10),
    ).rejects.toThrow(/不是有界数据白名单表/u);
    expect(fake.calls).toHaveLength(0);
  });

  it('删除数量来自执行器 rowCount；无行时为 0（幂等复跑）', async () => {
    const reference = new Date('2026-11-28T00:00:00Z');
    const empty = fakeExecutor(0);
    await expect(deleteExpiredLifecycleBatch(empty.executor, 'ai_cache', reference, 10)).resolves.toBe(0);
    const some = fakeExecutor(7);
    await expect(deleteExpiredLifecycleBatch(some.executor, 'ai_cache', reference, 10)).resolves.toBe(7);
  });
});
