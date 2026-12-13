# Function: selectBatchTargets()

```ts
function selectBatchTargets(executor: ModelLibrarySqlExecutor, batchId: string): Promise<ModelTargetRow[]>;
```

读取批次内全部 target 行（批次取消/状态重算用）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### batchId

`string`

批次 id。

## Returns

`Promise`\<[`ModelTargetRow`](../interfaces/ModelTargetRow.md)[]\>

target 行。
