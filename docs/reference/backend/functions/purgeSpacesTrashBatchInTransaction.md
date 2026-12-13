# Function: purgeSpacesTrashBatchInTransaction()

```ts
function purgeSpacesTrashBatchInTransaction(
   tx: SystemTx, 
   now: Date, 
   limit: number, 
   options: {
  files?: SpacesTrashFileReleasePort;
  retentionDays: number;
}
): Promise<SpacesTrashPurgeBatchResult>;
```

事务内执行一批回收站到期清理（供清理器与集成测试复用）。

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

### options

保留期与文件引用解除端口。

#### files?

[`SpacesTrashFileReleasePort`](../interfaces/SpacesTrashFileReleasePort.md)

#### retentionDays

`number`

## Returns

`Promise`\<[`SpacesTrashPurgeBatchResult`](../interfaces/SpacesTrashPurgeBatchResult.md)\>

本批结果。
