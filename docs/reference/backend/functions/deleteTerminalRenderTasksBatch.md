# Function: deleteTerminalRenderTasksBatch()

```ts
function deleteTerminalRenderTasksBatch(
   executor: SqlExecutor, 
   cutoff: Date, 
   limit?: number
): Promise<number>;
```

删除一批超过保留期的终态渲染任务。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

SQL 执行器（调用方事务内）。

### cutoff

`Date`

终态截止时刻（见 [renderRetentionCutoffs](renderRetentionCutoffs.md)）。

### limit?

`number` = `RENDER_RETENTION_BATCH_LIMIT`

单批上限（正整数；越界收敛到 1..5000）。

## Returns

`Promise`\<`number`\>

实际删除行数（0 表示已无超期终态任务）。
