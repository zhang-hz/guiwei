# Function: buildClearSessionCookie()

```ts
function buildClearSessionCookie(options?: SessionCookieOptions): string;
```

构造清除会话 Cookie 的头（登出/吊销）。

## Parameters

### options?

[`SessionCookieOptions`](../interfaces/SessionCookieOptions.md) = `{}`

安全模式；必须与签发时一致，否则不会清除实际 Cookie。

## Returns

`string`

`Set-Cookie` 头值，`Max-Age=0`。
