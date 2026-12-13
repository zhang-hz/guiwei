# Function: deleteTerminalModelTargetsBatch()

```ts
function deleteTerminalModelTargetsBatch(
   executor: SqlExecutor, 
   cutoff: Date, 
   limit?: number
): Promise<number>;
```

删除一批超过保留期的终态 target（先删其 run 并清 revision 引用）。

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

实际删除的 target 行数（0 表示已无超期终态 target）。

## Remarks

设计 §6.2 要求“清理 target 前先删除其 run”；run 可能是 review_pending 关联的已终态 run，
这里按 target 级联删除，不改变 target 之外的运行与 revision。
