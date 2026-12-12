# Function: isTerminalRunStatus()

```ts
function isTerminalRunStatus(status: "canceled" | "queued" | "running" | "waiting_human" | "done" | "failed"): boolean;
```

判断 Run 状态是否为终态。

## Parameters

### status

`"canceled"` \| `"queued"` \| `"running"` \| `"waiting_human"` \| `"done"` \| `"failed"`

Run 状态。

## Returns

`boolean`

终态返回 `true`。
