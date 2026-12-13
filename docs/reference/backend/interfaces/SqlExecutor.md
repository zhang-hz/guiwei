# Interface: SqlExecutor

最小 SQL 执行器接口：池、事务对象与锁辅助函数共享的查询能力。

## Remarks

之所以不直接依赖 `pg.Pool`/`pg.PoolClient`，是为了让 advisory lock、迁移运行器
与测试替身可以复用同一套辅助函数，而不把生命周期细节泄漏到调用方。

## Properties

### query

```ts
query: QueryFn;
```
