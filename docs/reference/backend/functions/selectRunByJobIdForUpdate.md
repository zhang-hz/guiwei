# Function: selectRunByJobIdForUpdate()

```ts
function selectRunByJobIdForUpdate(tx: SqlExecutor, jobId: string): Promise<RunRow | null>;
```

按 task ID 查询生产 Run 并加行锁（任务终结收敛使用）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### jobId

`string`

任务 ID。

## Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md) \| `null`\>

Run 行；不存在时 null。
