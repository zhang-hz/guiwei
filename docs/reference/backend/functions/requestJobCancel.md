# Function: requestJobCancel()

```ts
function requestJobCancel(tx: SqlExecutor, jobId: string): Promise<JobRow | null>;
```

登记取消请求（running 任务）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### jobId

`string`

任务 ID。

## Returns

`Promise`\<[`JobRow`](../interfaces/JobRow.md) \| `null`\>

更新后的任务行；任务不是 running 时 null。
