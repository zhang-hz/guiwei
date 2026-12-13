# Function: deleteExpiredHistoryBatch()

```ts
function deleteExpiredHistoryBatch(
   executor: SqlExecutor, 
   table: "item_moves" | "stock_logs" | "borrow_records" | "ai_usage" | "files", 
   cutoff: Date, 
   limit?: number
): Promise<number>;
```

删除一批超过保留期的历史记录行。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

SQL 执行器（调用方事务内）。

### table

`"item_moves"` \| `"stock_logs"` \| `"borrow_records"` \| `"ai_usage"` \| `"files"`

历史保留表名（必须来自 [HISTORY\_RETENTION\_TABLES](../variables/HISTORY_RETENTION_TABLES.md)）。

### cutoff

`Date`

保留截止时刻（见 [historyRetentionCutoff](historyRetentionCutoff.md)）。

### limit?

`number` = `HISTORY_RETENTION_BATCH_LIMIT`

单批上限（正整数；越界收敛到 1..5000）。

## Returns

`Promise`\<`number`\>

实际删除行数（0 表示该表已无超期行）。

## Throws

`table` 不在白名单时抛出（不执行任意 SQL）。
