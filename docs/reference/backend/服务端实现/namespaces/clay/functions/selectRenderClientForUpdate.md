# Function: selectRenderClientForUpdate()

```ts
function selectRenderClientForUpdate(
   executor: SqlExecutor, 
   clientId: string, 
   familyId: string
): Promise<ClayRenderClientRow | null>;
```

读取客户端行并加锁（领取任务时串行化同一客户端的并发请求）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

### clientId

`string`

客户端 id。

### familyId

`string`

家庭作用域。

## Returns

`Promise`\<[`ClayRenderClientRow`](../interfaces/ClayRenderClientRow.md) \| `null`\>

客户端行或 null。
