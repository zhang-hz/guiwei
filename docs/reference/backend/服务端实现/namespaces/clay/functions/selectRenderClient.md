# Function: selectRenderClient()

```ts
function selectRenderClient(
   executor: SqlExecutor, 
   clientId: string, 
   familyId: string
): Promise<ClayRenderClientRow | null>;
```

读取客户端行。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### clientId

`string`

### familyId

`string`

## Returns

`Promise`\<[`ClayRenderClientRow`](../interfaces/ClayRenderClientRow.md) \| `null`\>
