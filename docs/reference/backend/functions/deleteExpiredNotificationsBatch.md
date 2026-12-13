# Function: deleteExpiredNotificationsBatch()

```ts
function deleteExpiredNotificationsBatch(
   executor: SqlExecutor, 
   cutoffs: NotificationRetentionCutoffs, 
   limit?: number
): Promise<number>;
```

删除一批超过保留期的通知。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

SQL 执行器（调用方事务内）。

### cutoffs

[`NotificationRetentionCutoffs`](../interfaces/NotificationRetentionCutoffs.md)

已读/未读截止时刻（见 [notificationRetentionCutoffs](notificationRetentionCutoffs.md)）。

### limit?

`number` = `NOTIFICATIONS_RETENTION_BATCH_LIMIT`

单批上限（正整数；越界收敛到 1..5000）。

## Returns

`Promise`\<`number`\>

实际删除行数（0 表示已无超期通知）。
