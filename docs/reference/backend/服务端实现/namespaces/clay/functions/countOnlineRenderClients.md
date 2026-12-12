# Function: countOnlineRenderClients()

```ts
function countOnlineRenderClients(
   executor: SqlExecutor, 
   familyId: string, 
   now: Date
): Promise<number>;
```

在线客户端数（灰度/兜底判断）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### familyId

`string`

### now

`Date`

## Returns

`Promise`\<`number`\>
