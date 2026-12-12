# Function: deleteExpiredAuditLogsBatch()

```ts
function deleteExpiredAuditLogsBatch(
   executor: SqlExecutor, 
   cutoff: Date, 
   limit?: number
): Promise<number>;
```

删除一批超过保留期的审计行。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

SQL 执行器（调用方事务内）。

### cutoff

`Date`

保留截止时刻（见 [auditLogsRetentionCutoff](auditLogsRetentionCutoff.md)）。

### limit?

`number` = `AUDIT_LOGS_RETENTION_BATCH_LIMIT`

单批上限（正整数；越界收敛到 1..5000）。

## Returns

`Promise`\<`number`\>

实际删除行数（0 表示已无超期审计行）。
