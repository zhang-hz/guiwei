# Function: deleteDueFamilyBatchInTransaction()

```ts
function deleteDueFamilyBatchInTransaction(
   tx: SystemTx, 
   now: Date, 
   limit: number
): Promise<FamilyDeletionBatchResult>;
```

事务内删除一批到期注销家庭（供清理器与集成测试复用）。

## Parameters

### tx

[`SystemTx`](../interfaces/SystemTx.md)

系统事务。

### now

`Date`

判定基准时刻（`deletion_scheduled_at <= now` 才删除）。

### limit

`number`

单批家庭数。

## Returns

`Promise`\<[`FamilyDeletionBatchResult`](../interfaces/FamilyDeletionBatchResult.md)\>

本批结果；媒体对象键需由调用方在事务提交后删除。
