/**
 * 柜子/收纳盒回收站到期清理单元测试（保存点隔离与“绝不强删”）。
 *
 * 覆盖：候选逐行在保存点内删除；外键阻塞（SQLSTATE 23503）只跳过该候选并计数、继续处理后续候选；
 * 缺少文件引用解除端口时带封面引用的柜子按阻塞跳过；审计写入不含实体名称。SQL 真实行为由
 * `test/integration/spaces-trash.test.ts` 覆盖。
 */
import { describe, expect, it } from 'vitest';

import { purgeSpacesTrashBatchInTransaction } from './trash-cleanup.js';

/** 候选行。 */
function candidate(kind: 'cabinet' | 'container', id: string, hoursAgo: number) {
  return {
    kind,
    id,
    family_id: 'family-1',
    deleted_at: new Date(Date.now() - hoursAgo * 60 * 60 * 1_000),
  };
}

/** 假事务：按 SQL 内容分派结果；记录审计写入。 */
function fakeTransaction(options: {
  readonly cabinets: ReadonlyArray<ReturnType<typeof candidate>>;
  readonly containers?: ReadonlyArray<ReturnType<typeof candidate>>;
  readonly blockedIds: ReadonlySet<string>;
  readonly refs?: ReadonlyArray<{ file_id: string; owner_type: 'cabinet' | 'room' }>;
}) {
  const queries: string[] = [];
  const audits: string[] = [];
  const transaction = {
    queries,
    audits,
    async query(sql: string, values?: readonly unknown[]) {
      queries.push(sql);
      if (sql.includes('FROM cabinets') && sql.includes('FOR UPDATE')) {
        return { rows: options.cabinets, rowCount: options.cabinets.length };
      }
      if (sql.includes('FROM containers') && sql.includes('FOR UPDATE')) {
        const rows = options.containers ?? [];
        return { rows, rowCount: rows.length };
      }
      if (sql.includes('FROM file_refs')) {
        return { rows: options.refs ?? [], rowCount: (options.refs ?? []).length };
      }
      if (sql.startsWith('DELETE FROM cabinets') || sql.startsWith('DELETE FROM containers')) {
        const id = String(values?.[0] ?? '');
        if (options.blockedIds.has(id)) {
          const error = new Error('外键阻塞') as Error & { code: string };
          error.code = '23503';
          throw error;
        }
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO audit_logs')) {
        audits.push(String(values?.[3] ?? ''));
        return { rows: [], rowCount: 1 };
      }
      // SAVEPOINT / RELEASE / ROLLBACK TO SAVEPOINT
      return { rows: [], rowCount: 0 };
    },
  };
  return transaction;
}

/** 在假事务内执行（绕过 UoW，直接调用事务级函数）。 */
async function run(transaction: ReturnType<typeof fakeTransaction>) {
  return purgeSpacesTrashBatchInTransaction(transaction as never, new Date(), 10, {
    retentionDays: 30,
  });
}

describe('purgeSpacesTrashBatchInTransaction', () => {
  it('被 RESTRICT 阻塞的候选跳过并计数，其余候选继续删除', async () => {
    const blocked = candidate('cabinet', 'cabinet-blocked', 24 * 40);
    const purged = candidate('cabinet', 'cabinet-purged', 24 * 41);
    const transaction = fakeTransaction({
      cabinets: [blocked, purged],
      blockedIds: new Set(['cabinet-blocked']),
    });
    const result = await run(transaction);
    expect(result).toMatchObject({ purgedCabinets: 1, purgedContainers: 0, skippedBlocked: 1, hasMore: false });
    // 保存点用于隔离阻塞候选，整批不因单个外键错误回滚。
    expect(transaction.queries.filter((sql) => sql === 'SAVEPOINT spaces_trash_candidate')).toHaveLength(2);
    expect(transaction.queries.filter((sql) => sql === 'ROLLBACK TO SAVEPOINT spaces_trash_candidate')).toHaveLength(1);
    // 审计只含被删候选 id，不含名称等用户内容。
    expect(transaction.audits).toEqual(['cabinet-purged']);
  });

  it('缺少文件解除端口时带封面引用的柜子按阻塞跳过（不强删、不悬空引用）', async () => {
    const cabinet = candidate('cabinet', 'cabinet-with-cover', 24 * 40);
    const transaction = fakeTransaction({
      cabinets: [cabinet],
      blockedIds: new Set(),
      refs: [{ file_id: 'file-1', owner_type: 'cabinet' }],
    });
    const result = await run(transaction);
    expect(result).toMatchObject({ purgedCabinets: 0, skippedBlocked: 1 });
    expect(transaction.queries.some((sql) => sql.startsWith('DELETE FROM cabinets'))).toBe(false);
    expect(transaction.audits).toEqual([]);
  });

  it('全部删除成功时写审计并返回删除计数', async () => {
    const cabinet = candidate('cabinet', 'cabinet-ok', 24 * 40);
    const container = candidate('container', 'container-ok', 24 * 40);
    const transaction = fakeTransaction({
      cabinets: [cabinet],
      containers: [container],
      blockedIds: new Set(),
    });
    const result = await run(transaction);
    expect(result).toMatchObject({ purgedCabinets: 1, purgedContainers: 1, skippedBlocked: 0 });
    expect(transaction.audits.sort()).toEqual(['cabinet-ok', 'container-ok']);
  });
});
