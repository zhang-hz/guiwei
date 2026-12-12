# Function: lockBatch()

```ts
function lockBatch(executor: ModelLibrarySqlExecutor, batchId: string): Promise<ModelBatchRow | null>;
```

锁定批次行。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### batchId

`string`

批次 id。

## Returns

`Promise`\<[`ModelBatchRow`](../interfaces/ModelBatchRow.md) \| `null`\>

批次行；不存在返回 null。
