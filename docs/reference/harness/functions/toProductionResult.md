# Function: toProductionResult()

```ts
function toProductionResult(
   runId: string, 
   status: "canceled" | "queued" | "running" | "waiting_human" | "done" | "failed", 
   checkpoint: RunCheckpoint, 
   failure: RunFailure | null
): ProductionRunResult;
```

组装生产 Run 结果。

## Parameters

### runId

`string`

### status

`"canceled"` \| `"queued"` \| `"running"` \| `"waiting_human"` \| `"done"` \| `"failed"`

### checkpoint

[`RunCheckpoint`](../interfaces/RunCheckpoint.md)

### failure

[`RunFailure`](../interfaces/RunFailure.md) \| `null`

## Returns

[`ProductionRunResult`](../interfaces/ProductionRunResult.md)
