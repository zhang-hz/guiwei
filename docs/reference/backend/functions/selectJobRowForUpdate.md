# Function: selectJobRowForUpdate()

```ts
function selectJobRowForUpdate(tx: SqlExecutor, jobId: string): Promise<JobRow | null>;
```

读取任务行并加行级锁（取消/重放等状态变更前使用）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### jobId

`string`

任务 ID。

## Returns

`Promise`\<[`JobRow`](../interfaces/JobRow.md) \| `null`\>

任务行；不存在时 null。
