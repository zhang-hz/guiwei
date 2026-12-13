# Function: providerFailureError()

```ts
function providerFailureError(failure: AiProviderFailure): AiDomainError;
```

Provider 失败 → 稳定错误码。

## Parameters

### failure

[`AiProviderFailure`](../interfaces/AiProviderFailure.md)

Provider 失败结果（分类来自 Harness 网关）。

## Returns

[`AiDomainError`](../classes/AiDomainError.md)

429 `RATE_LIMITED` 或 503 `AI_UNAVAILABLE`；不携带上游正文。
