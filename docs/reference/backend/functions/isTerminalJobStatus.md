# Function: isTerminalJobStatus()

```ts
function isTerminalJobStatus(status: "done" | "dead" | "queued" | "running" | "canceled"): boolean;
```

判断任务是否处于终态。

## Parameters

### status

`"done"` \| `"dead"` \| `"queued"` \| `"running"` \| `"canceled"`

任务状态。

## Returns

`boolean`

终态返回 true。
