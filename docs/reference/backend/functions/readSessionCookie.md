# Function: readSessionCookie()

```ts
function readSessionCookie(cookieHeader: string | undefined, options?: SessionCookieOptions): string | undefined;
```

从 Cookie 头解析会话 token。

## Parameters

### cookieHeader

`string` \| `undefined`

原始 Cookie 头。

### options?

[`SessionCookieOptions`](../interfaces/SessionCookieOptions.md) = `{}`

安全模式；默认只接受 `__Host-guiwei_sid`，避免子域注入的非前缀 Cookie
  在 HTTPS 部署中被当作会话。

## Returns

`string` \| `undefined`

会话令牌；缺失/空值/格式异常返回 undefined。
