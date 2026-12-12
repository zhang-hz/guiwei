# Function: computeBatchStatus()

```ts
function computeBatchStatus(targets: readonly ModelTargetStatusRow[], current: "done" | "running" | "failed" | "cancelled" | "open"): "done" | "running" | "failed" | "cancelled" | "open";
```

由 target 状态集合重算批次状态。

## Parameters

### targets

readonly [`ModelTargetStatusRow`](../type-aliases/ModelTargetStatusRow.md)[]

批次内 target 状态；空批次保持 `open`。

### current

`"done"` \| `"running"` \| `"failed"` \| `"cancelled"` \| `"open"`

当前批次状态（取消是单向终态，保持 cancelled）。

## Returns

`"done"` \| `"running"` \| `"failed"` \| `"cancelled"` \| `"open"`

目标批次状态。
