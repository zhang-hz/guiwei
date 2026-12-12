# Function: buildRunCheckpoint()

```ts
function buildRunCheckpoint(context: RunExecutionContext, savedAt: Date): RunCheckpoint;
```

构造生产 Run 检查点。

## Parameters

### context

[`RunExecutionContext`](../interfaces/RunExecutionContext.md)

执行上下文。

### savedAt

`Date`

保存时刻（UTC）。

## Returns

[`RunCheckpoint`](../interfaces/RunCheckpoint.md)

可落 `runs.checkpoint` 的检查点对象。
