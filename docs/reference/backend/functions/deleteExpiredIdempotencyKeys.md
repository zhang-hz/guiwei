# Function: deleteExpiredIdempotencyKeys()

```ts
function deleteExpiredIdempotencyKeys(
   executor: SqlExecutor, 
   now: Date, 
   maxAgeCutoff: Date, 
   limit?: number
): Promise<number>;
```

删除一批应清理的幂等键：`expires_at` 已过，或创建时间超过安全保留期（防止异常 TTL/时钟导致永久堆积）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务/连接执行器。

### now

`Date`

当前时刻（`expires_at < now` 才删除）。

### maxAgeCutoff

`Date`

安全保留期截止（`created_at < cutoff` 也删除；通常远大于幂等 TTL）。

### limit?

`number` = `RETENTION_BATCH_LIMIT`

单批上限。

## Returns

`Promise`\<`number`\>

实际删除行数。
