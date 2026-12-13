# Function: deleteTerminalModelBatchesBatch()

```ts
function deleteTerminalModelBatchesBatch(
   executor: SqlExecutor, 
   cutoff: Date, 
   limit?: number
): Promise<number>;
```

删除一批超过保留期的终态 batch（删除前解除 target.batch_id 引用）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

SQL 执行器（调用方事务内）。

### cutoff

`Date`

终态截止时刻（见 [modelLibraryRetentionCutoffs](modelLibraryRetentionCutoffs.md)）。

### limit?

`number` = `MODEL_LIBRARY_RETENTION_BATCH_LIMIT`

单批上限（正整数；越界收敛到 1..5000）。

## Returns

`Promise`\<`number`\>

实际删除的 batch 行数（0 表示已无超期终态 batch）。
