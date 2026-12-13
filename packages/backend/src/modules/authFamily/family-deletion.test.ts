/**
 * 家庭注销冷静期到期执行器单元测试（开关/备份门语义与事务编排）。
 *
 * 覆盖：默认关闭时不打开事务、不删除任何数据（返回显式 skipped）；两项开关同时为真时按系统事务
 * 执行一批删除；无候选时返回空结果。SQL 行为由 `test/integration/family-deletion.test.ts` 覆盖。
 */
import { describe, expect, it } from 'vitest';

import { FamilyDeletionCleanup } from './family-deletion.js';

/** 假系统事务：所有查询返回空结果。 */
function fakeTransaction() {
  const queries: string[] = [];
  return {
    queries,
    query: async (sql: string) => {
      queries.push(sql);
      return { rows: [], rowCount: 0 };
    },
  };
}

/** 假 UoW：记录 runSystem 调用。 */
function fakeUow(transaction: ReturnType<typeof fakeTransaction>) {
  const calls: Array<{ requestId: string; timeoutMs?: number }> = [];
  return {
    calls,
    runSystem: async <T>(
      options: { readonly requestId: string; readonly timeoutMs?: number },
      work: (tx: never) => Promise<T>,
    ): Promise<T> => {
      calls.push({ requestId: options.requestId, ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }) });
      return work(transaction as never);
    },
  };
}

describe('FamilyDeletionCleanup 开关与备份门', () => {
  it('默认关闭：不打开事务、不删除任何数据，返回 skipped + disabled', async () => {
    const transaction = fakeTransaction();
    const uow = fakeUow(transaction);
    const cleanup = new FamilyDeletionCleanup({ uow });
    expect(cleanup.isEnabled()).toBe(false);
    const result = await cleanup.deleteBatch();
    expect(result).toMatchObject({
      skipped: true,
      skipReason: 'disabled',
      deletedFamilies: 0,
      deletedUsers: 0,
      mediaStorageKeys: [],
      hasMore: false,
    });
    expect(uow.calls).toEqual([]);
    expect(transaction.queries).toEqual([]);
  });

  it('开关开启：按系统事务执行一批（无候选时返回空结果）', async () => {
    const transaction = fakeTransaction();
    const uow = fakeUow(transaction);
    const cleanup = new FamilyDeletionCleanup({ uow, enabled: true });
    expect(cleanup.isEnabled()).toBe(true);
    const result = await cleanup.deleteBatch(2);
    expect(result).toMatchObject({
      skipped: false,
      deletedFamilies: 0,
      deletedUsers: 0,
      mediaStorageKeys: [],
      hasMore: false,
    });
    expect(uow.calls).toHaveLength(1);
    expect(uow.calls[0]?.requestId).toBe('ops:family-deletion:cleanup');
    // 单批事务预算显式放宽（家庭级联删除可能远大于普通请求事务）。
    expect(uow.calls[0]?.timeoutMs).toBeGreaterThanOrEqual(60_000);
    expect(transaction.queries.some((sql) => sql.includes('FROM families'))).toBe(true);
  });

  it('enabled 仅由组合根合并两个环境变量决定：构造参数为假即关闭', async () => {
    const uow = fakeUow(fakeTransaction());
    const cleanup = new FamilyDeletionCleanup({ uow, enabled: false });
    const result = await cleanup.deleteBatch();
    expect(result.skipped).toBe(true);
    expect(uow.calls).toHaveLength(0);
  });
});
