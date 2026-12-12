# Function: expireRenderLeases()

```ts
function expireRenderLeases(
   deps: ClayRenderLeaseDeps, 
   executor: SqlExecutor, 
   limit?: number
): Promise<ExpireRenderLeasesResult>;
```

结算过期租约/截止任务（worker 定时器调用；需在系统事务内）。

## Parameters

### deps

[`ClayRenderLeaseDeps`](../interfaces/ClayRenderLeaseDeps.md)

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

### limit?

`number` = `20`

单次最多处理行数（避免长事务）。

## Returns

`Promise`\<[`ExpireRenderLeasesResult`](../interfaces/ExpireRenderLeasesResult.md)\>

重排/兜底清单。
