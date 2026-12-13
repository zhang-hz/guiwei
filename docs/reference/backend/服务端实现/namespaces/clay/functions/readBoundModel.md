# Function: readBoundModel()

```ts
function readBoundModel(executor: SqlExecutor, input: ReadBoundModelInput): Promise<BoundModelReadResult>;
```

读取物品绑定模型的解析结果（无 fallback；不可用给稳定原因）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务/池执行器。

### input

[`ReadBoundModelInput`](../interfaces/ReadBoundModelInput.md)

绑定读取输入。

## Returns

`Promise`\<[`BoundModelReadResult`](../interfaces/BoundModelReadResult.md)\>

解析结果。
