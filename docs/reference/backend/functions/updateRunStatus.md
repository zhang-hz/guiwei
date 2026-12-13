# Function: updateRunStatus()

```ts
function updateRunStatus(
   tx: SqlExecutor, 
   runId: string, 
   status: "done" | "queued" | "running" | "waiting_human" | "failed" | "canceled", 
   patch?: RunStatusPatch
): Promise<RunRow | null>;
```

更新 Run 状态与附加字段。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### runId

`string`

Run ID。

### status

`"done"` \| `"queued"` \| `"running"` \| `"waiting_human"` \| `"failed"` \| `"canceled"`

目标状态。

### patch?

[`RunStatusPatch`](../interfaces/RunStatusPatch.md) = `{}`

附加字段。

## Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md) \| `null`\>

更新后的 Run 行；Run 不存在时 null。
