/**
 * `repository.ts` 引用对账单元测试：非终态 Run 资产保护范围。
 *
 * 覆盖：
 * - 软删条件与 Run 资产排除条件同时生效（`file_refs` 无引用 + 非终态 Run 拥有）；
 * - 非终态 Run 状态词表固定为 `queued`/`running`/`waiting_human`（终态不保护）；
 * - 检查点五视图 `imageIdentity.images[].fileId` 与 `files.meta.runId` 两种归属都进入保护参数；
 * - 对账结果同时返回软删数与保护保留数（`ops.cleanup` 审计标记）。
 *
 * 约束：fake executor 只记录 SQL/参数并返回固定行，不连接真实数据库。
 */
import { describe, expect, it } from 'vitest';

import type { SqlExecutor } from '../../db/query.js';
import { reconcileUnreferencedFiles } from './repository.js';

/** 记录一次 SQL 调用。 */
interface QueryCall {
  readonly sql: string;
  readonly params: readonly unknown[];
}

/** fake executor 的固定返回配置。 */
interface FakeExecutorOptions {
  /** 非终态 Run 行（含检查点五视图）。 */
  readonly runs: ReadonlyArray<{ readonly id: string; readonly images: unknown }>;
  /** 满足删除条件但被保护的文件数。 */
  readonly protectedCount: string;
  /** 实际软删行数。 */
  readonly deletedRowCount: number;
}

/** 创建 fake executor（按 SQL 特征分派返回）。 */
function fakeExecutor(options: FakeExecutorOptions): { readonly executor: SqlExecutor; readonly calls: QueryCall[] } {
  const calls: QueryCall[] = [];
  const executor = {
    async query(sql: string, params?: readonly unknown[]) {
      calls.push({ sql, params: params ?? [] });
      if (sql.includes('FROM runs r')) {
        return { rows: options.runs, rowCount: options.runs.length };
      }
      if (sql.includes('count(*)')) {
        return { rows: [{ count: options.protectedCount }], rowCount: 1 };
      }
      return { rows: [], rowCount: options.deletedRowCount };
    },
  } as unknown as SqlExecutor;
  return { executor, calls };
}

describe('reconcileUnreferencedFiles', () => {
  it('只保护非终态 Run（queued/running/waiting_human）的资产', async () => {
    const fake = fakeExecutor({ runs: [], protectedCount: '0', deletedRowCount: 0 });
    await reconcileUnreferencedFiles(fake.executor, 0);
    const scopeCall = fake.calls.find((call) => call.sql.includes('FROM runs r'));
    expect(scopeCall?.params[0]).toEqual(['queued', 'running', 'waiting_human']);
  });

  it('保护范围包含 files.meta.runId 与检查点五视图 fileId；结果返回软删数与保护数', async () => {
    const fake = fakeExecutor({
      runs: [
        {
          id: 'run-waiting',
          images: [{ fileId: 'file-hero' }, { fileId: 'file-front' }, null, { fileId: 42 }],
        },
        { id: 'run-running', images: null },
      ],
      protectedCount: '2',
      deletedRowCount: 3,
    });
    const result = await reconcileUnreferencedFiles(fake.executor, 24 * 60 * 60 * 1_000);
    expect(result).toEqual({ deleted: 3, protectedRunAssets: 2 });
    const updateCall = fake.calls.find((call) => call.sql.includes('UPDATE files'));
    expect(updateCall).toBeDefined();
    expect(updateCall?.sql).toContain("COALESCE(f.meta->>'runId', '') = ANY($3::text[])");
    expect(updateCall?.sql).toContain('f.id::text = ANY($2::text[])');
    expect(updateCall?.params[1]).toEqual(['file-hero', 'file-front']);
    expect(updateCall?.params[2]).toEqual(['run-waiting', 'run-running']);
    expect(updateCall?.params[0]).toBe(86_400);
  });

  it('没有非终态 Run 时不保护任何文件（空数组参数）', async () => {
    const fake = fakeExecutor({ runs: [], protectedCount: '0', deletedRowCount: 1 });
    const result = await reconcileUnreferencedFiles(fake.executor, 0);
    expect(result).toEqual({ deleted: 1, protectedRunAssets: 0 });
    const updateCall = fake.calls.find((call) => call.sql.includes('UPDATE files'));
    expect(updateCall?.params[1]).toEqual([]);
    expect(updateCall?.params[2]).toEqual([]);
  });
});
