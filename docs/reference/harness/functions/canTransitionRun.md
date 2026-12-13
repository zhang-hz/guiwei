# Function: canTransitionRun()

```ts
function canTransitionRun(
   kind: "runtime" | "production", 
   from: "canceled" | "queued" | "running" | "waiting_human" | "done" | "failed", 
   to: "canceled" | "queued" | "running" | "waiting_human" | "done" | "failed"
): boolean;
```

判断一次 Run 状态迁移是否合法。

## Parameters

### kind

`"runtime"` \| `"production"`

Run 类型。

### from

`"canceled"` \| `"queued"` \| `"running"` \| `"waiting_human"` \| `"done"` \| `"failed"`

起始状态。

### to

`"canceled"` \| `"queued"` \| `"running"` \| `"waiting_human"` \| `"done"` \| `"failed"`

目标状态。

## Returns

`boolean`

迁移合法返回 `true`；同状态自迁移按非法处理。
