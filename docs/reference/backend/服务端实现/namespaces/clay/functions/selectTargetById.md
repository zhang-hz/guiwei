# Function: selectTargetById()

```ts
function selectTargetById(executor: ModelLibrarySqlExecutor, targetId: string): Promise<ModelTargetRow | null>;
```

按 target id 读取 target（不按模型过滤；调用方校验模型归属）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### targetId

`string`

target id。

## Returns

`Promise`\<[`ModelTargetRow`](../interfaces/ModelTargetRow.md) \| `null`\>

target 行；不存在返回 null。
