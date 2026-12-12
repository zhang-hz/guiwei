# Function: markJobCanceled()

```ts
function markJobCanceled(
   tx: SqlExecutor, 
   jobId: string, 
   fromStatus: "queued" | "running"
): Promise<JobRow | null>;
```

任务取消结算（Worker 检查点/排队期取消）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### jobId

`string`

任务 ID。

### fromStatus

`"queued"` \| `"running"`

允许取消的当前状态（queued 或 running）。

## Returns

`Promise`\<[`JobRow`](../interfaces/JobRow.md) \| `null`\>

更新后的任务行；状态不允许时 null。
