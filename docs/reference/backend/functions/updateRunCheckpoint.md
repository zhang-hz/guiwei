# Function: updateRunCheckpoint()

```ts
function updateRunCheckpoint(
   tx: SqlExecutor, 
   runId: string, 
   checkpoint: Readonly<Record<string, unknown>>
): Promise<RunRow | null>;
```

保存检查点（不改变状态）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### runId

`string`

Run ID。

### checkpoint

`Readonly`\<`Record`\<`string`, `unknown`\>\>

检查点数据。

## Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md) \| `null`\>

更新后的 Run 行；不存在时 null。
