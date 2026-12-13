# Function: mapClayRenderError()

```ts
function mapClayRenderError(error: unknown): JobExecutionError;
```

渲染错误 → 任务错误（retryable 决定重试/死信）。

## Parameters

### error

`unknown`

## Returns

[`JobExecutionError`](../../../../classes/JobExecutionError.md)
