# Function: rateLimited()

```ts
function rateLimited(retryAfterSeconds: number, message?: string): AuthFamilyError;
```

认证入口限流/临时锁定（429 RATE_LIMITED，附建议等待秒数）。

## Parameters

### retryAfterSeconds

`number`

### message?

`string` = `'登录尝试过多，请稍后重试'`

## Returns

[`AuthFamilyError`](../classes/AuthFamilyError.md)
