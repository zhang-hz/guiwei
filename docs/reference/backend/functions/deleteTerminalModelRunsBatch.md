# Function: deleteTerminalModelRunsBatch()

```ts
function deleteTerminalModelRunsBatch(
   executor: SqlExecutor, 
   cutoff: Date, 
   limit?: number
): Promise<number>;
```

删除一批超过保留期的终态模型运行。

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

实际删除的运行行数（0 表示已无超期终态运行）。

## Remarks

同一条语句内先清空 `model_revisions.registered_by_run_id` 再删除运行；revision 内容/审核/
当前指针不受影响。外键本身的 `ON DELETE SET NULL` 只作兜底，显式清理保证顺序可断言。
