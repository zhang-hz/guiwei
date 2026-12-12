# Function: clearRunCheckpoint()

```ts
function clearRunCheckpoint(tx: SqlExecutor, runId: string): Promise<RunRow | null>;
```

清空检查点正文（终态清理使用；只保留状态/错误摘要）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### runId

`string`

Run ID。

## Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md) \| `null`\>

更新后的 Run 行；不存在时 null。
