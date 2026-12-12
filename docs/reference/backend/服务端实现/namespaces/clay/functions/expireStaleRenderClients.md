# Function: expireStaleRenderClients()

```ts
function expireStaleRenderClients(executor: SqlExecutor, now: Date): Promise<number>;
```

批量把心跳过期的客户端置 offline。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### now

`Date`

## Returns

`Promise`\<`number`\>
