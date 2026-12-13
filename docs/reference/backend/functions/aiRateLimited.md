# Function: aiRateLimited()

```ts
function aiRateLimited(retryAfterSeconds?: number): AiDomainError;
```

AI Provider 限流（429）。

## Parameters

### retryAfterSeconds?

`number` = `60`

建议退避秒数（至少 1）。

## Returns

[`AiDomainError`](../classes/AiDomainError.md)

带 `retryAfter` 扩展的 429 `RATE_LIMITED`。
