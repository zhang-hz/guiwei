# Function: selectBatchModelIds()

```ts
function selectBatchModelIds(executor: ModelLibrarySqlExecutor, batchId: string): Promise<readonly string[]>;
```

读取批次内可管理模型 id 集合（加入 target 前权限复核）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### batchId

`string`

批次 id。

## Returns

`Promise`\<readonly `string`[]\>

模型 id 集合。
