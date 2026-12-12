# Function: deleteTerminalJobs()

```ts
function deleteTerminalJobs(
   executor: SqlExecutor, 
   cutoffBefore: Date, 
   limit?: number
): Promise<number>;
```

删除一批超期终结态任务（级联 job_events 与 job 关联 Run）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务/连接执行器。

### cutoffBefore

`Date`

截止时刻（`finished_at/updated_at` 早于该时刻才删除）。

### limit?

`number` = `RETENTION_BATCH_LIMIT`

单批上限。

## Returns

`Promise`\<`number`\>

实际删除行数。
