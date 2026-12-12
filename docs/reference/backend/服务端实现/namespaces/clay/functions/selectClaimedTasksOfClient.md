# Function: selectClaimedTasksOfClient()

```ts
function selectClaimedTasksOfClient(executor: SqlExecutor, clientId: string): Promise<readonly ClayRenderTaskRow[]>;
```

客户端当前持有任务（心跳返回取消名单）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### clientId

`string`

## Returns

`Promise`\<readonly [`ClayRenderTaskRow`](../interfaces/ClayRenderTaskRow.md)[]\>
