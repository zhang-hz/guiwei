# Function: assertRunTransition()

```ts
function assertRunTransition(
   kind: "runtime" | "production", 
   from: "canceled" | "queued" | "running" | "waiting_human" | "done" | "failed", 
   to: "canceled" | "queued" | "running" | "waiting_human" | "done" | "failed"
): void;
```

校验 Run 状态迁移；非法时抛错（属于 Harness/Host 协作缺陷，不进入对外响应）。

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

`void`

## Throws

Error 迁移非法时抛出；消息只含状态名。
