# Function: markRenderClientOffline()

```ts
function markRenderClientOffline(
   executor: SqlExecutor, 
   clientId: string, 
   now: Date
): Promise<void>;
```

客户端下线（释放租约；不删除行，保留审计）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### clientId

`string`

### now

`Date`

## Returns

`Promise`\<`void`\>
