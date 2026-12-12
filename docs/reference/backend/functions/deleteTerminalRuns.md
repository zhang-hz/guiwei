# Function: deleteTerminalRuns()

```ts
function deleteTerminalRuns(
   executor: SqlExecutor, 
   cutoffBefore: Date, 
   limit?: number
): Promise<number>;
```

删除一批超期终结态 Run（run_steps 级联）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务/连接执行器。

### cutoffBefore

`Date`

截止时刻。

### limit?

`number` = `RUNS_RETENTION_BATCH_LIMIT`

单批上限。

## Returns

`Promise`\<`number`\>

实际删除行数。
