# Function: expireExportArchiveBatchInTransaction()

```ts
function expireExportArchiveBatchInTransaction(
   tx: SystemTx, 
   now: Date, 
   limit: number
): Promise<ExportArchiveCleanupBatchResult>;
```

事务内执行一批导出产物清理（供清理器与集成测试复用）。

## Parameters

### tx

[`SystemTx`](../interfaces/SystemTx.md)

系统事务。

### now

`Date`

判定基准时刻。

### limit

`number`

单批上限。

## Returns

`Promise`\<[`ExportArchiveCleanupBatchResult`](../interfaces/ExportArchiveCleanupBatchResult.md)\>

本批计数与是否还有后续批次。
