# Function: selectRunById()

```ts
function selectRunById(executor: SqlExecutor, runId: string): Promise<RunRow | null>;
```

按 ID 查询 Run。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

执行器。

### runId

`string`

Run ID。

## Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md) \| `null`\>

Run 行；不存在时 null。
