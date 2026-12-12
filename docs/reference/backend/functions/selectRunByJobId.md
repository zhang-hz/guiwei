# Function: selectRunByJobId()

```ts
function selectRunByJobId(executor: SqlExecutor, jobId: string): Promise<RunRow | null>;
```

按 task ID 查询最近一次生产 Run。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

执行器。

### jobId

`string`

任务 ID。

## Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md) \| `null`\>

Run 行；不存在时 null。
