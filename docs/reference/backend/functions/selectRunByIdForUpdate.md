# Function: selectRunByIdForUpdate()

```ts
function selectRunByIdForUpdate(tx: SqlExecutor, runId: string): Promise<RunRow | null>;
```

按 ID 查询并加行锁（状态迁移前使用）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### runId

`string`

Run ID。

## Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md) \| `null`\>

Run 行；不存在时 null。
