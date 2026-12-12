# Function: countClaimedTasks()

```ts
function countClaimedTasks(executor: SqlExecutor, clientId: string): Promise<number>;
```

客户端当前持有租约数（maxConcurrent 限制）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### clientId

`string`

## Returns

`Promise`\<`number`\>
