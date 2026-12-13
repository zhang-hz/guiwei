# Function: buildSessionCookie()

```ts
function buildSessionCookie(
   token: string, 
   expiresAt: Date, 
   options?: SessionCookieOptions
): string;
```

构造 Set-Cookie 头。

## Parameters

### token

`string`

会话令牌明文（只在 Cookie 中出现）。

### expiresAt

`Date`

过期时间（绝对上限已在签发/续期时计入）。

### options?

[`SessionCookieOptions`](../interfaces/SessionCookieOptions.md) = `{}`

安全模式；默认 Secure + `__Host-` 前缀，仅本机 HTTP 开发传 `secure:false`。

## Returns

`string`

`Set-Cookie` 头值；包含 HttpOnly、SameSite=Lax、Path=/，Secure 模式无 Domain。
