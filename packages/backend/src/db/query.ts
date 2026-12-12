import type { QueryResult, QueryResultRow } from 'pg';

/**
 * 参数化 SQL 访问函数。
 *
 * @remarks 所有 SQL 必须通过参数绑定传入值，禁止字符串拼接用户输入；返回 `pg` 的查询结果对象。
 * repository 层只接收本类型（或持有本类型的 Tx），从而保证「事务外 SQL」与「跨模块 SQL」
 * 不会以自由函数的形式扩散到业务代码。
 *
 * @typeParam R 结果行类型；默认 `QueryResultRow`。
 * @param text 单条 SQL 语句（不支持一次传入多条语句；迁移文件由迁移运行器单独执行）。
 * @param values 位置参数（`$1`、`$2` …），不得包含未脱敏密钥。
 * @returns PG 查询结果。
 */
export type QueryFn = <R extends QueryResultRow = QueryResultRow>(
  text: string,
  values?: readonly unknown[],
) => Promise<QueryResult<R>>;

/**
 * 最小 SQL 执行器接口：池、事务对象与锁辅助函数共享的查询能力。
 *
 * @remarks 之所以不直接依赖 `pg.Pool`/`pg.PoolClient`，是为了让 advisory lock、迁移运行器
 * 与测试替身可以复用同一套辅助函数，而不把生命周期细节泄漏到调用方。
 */
export interface SqlExecutor {
  query: QueryFn;
}
