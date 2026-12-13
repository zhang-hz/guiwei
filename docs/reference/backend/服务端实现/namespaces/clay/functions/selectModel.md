# Function: selectModel()

```ts
function selectModel(executor: ModelLibrarySqlExecutor, modelId: string): Promise<ModelRow | null>;
```

按 id 读取模型（不加锁）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### modelId

`string`

模型 id。

## Returns

`Promise`\<[`ModelRow`](../interfaces/ModelRow.md) \| `null`\>

模型行；不存在返回 null。
