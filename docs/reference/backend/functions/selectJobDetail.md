# Function: selectJobDetail()

```ts
function selectJobDetail(executor: SqlExecutor, jobId: string): Promise<JobDetailRow | null>;
```

查询任务详情。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务或连接执行器。

### jobId

`string`

任务 ID。

## Returns

`Promise`\<[`JobDetailRow`](../interfaces/JobDetailRow.md) \| `null`\>

详情行；不存在时 null。
