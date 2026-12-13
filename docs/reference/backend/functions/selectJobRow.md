# Function: selectJobRow()

```ts
function selectJobRow(executor: SqlExecutor, jobId: string): Promise<JobRow | null>;
```

按 ID 查询任务行（不含 Run/事件；Worker/服务内部使用）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务或连接执行器。

### jobId

`string`

任务 ID。

## Returns

`Promise`\<[`JobRow`](../interfaces/JobRow.md) \| `null`\>

任务行；不存在时 null。
