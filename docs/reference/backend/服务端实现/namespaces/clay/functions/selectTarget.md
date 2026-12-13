# Function: selectTarget()

```ts
function selectTarget(
   executor: ModelLibrarySqlExecutor, 
   modelId: string, 
   targetId: string
): Promise<ModelTargetRow | null>;
```

按 `(model_id, target_id)` 读取 target（不加锁）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### modelId

`string`

模型 id。

### targetId

`string`

target id。

## Returns

`Promise`\<[`ModelTargetRow`](../interfaces/ModelTargetRow.md) \| `null`\>

target 行；不存在返回 null。
