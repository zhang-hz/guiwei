# Function: selectClayModel()

```ts
function selectClayModel(executor: SqlExecutor, modelId: string): Promise<ClayModelRow | null>;
```

按 id 读取旧模型行（不过滤软删，由调用方判断）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务/池执行器。

### modelId

`string`

模型 id。

## Returns

`Promise`\<[`ClayModelRow`](../interfaces/ClayModelRow.md) \| `null`\>

模型行或 null。
