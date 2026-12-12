# Function: upsertRenderClient()

```ts
function upsertRenderClient(executor: SqlExecutor, input: UpsertClientInput): Promise<ClayRenderClientRow>;
```

按 family+user+clientKey upsert 客户端（重连复用同一行，刷新租约与能力）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

### input

[`UpsertClientInput`](../interfaces/UpsertClientInput.md)

客户端字段。

## Returns

`Promise`\<[`ClayRenderClientRow`](../interfaces/ClayRenderClientRow.md)\>

客户端行。
