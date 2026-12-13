# Variable: PasskeyBeginRequest

```ts
const PasskeyBeginRequest: ZodObject<{
  loginId: ZodOptional<ZodString>;
}, $strict>;
```

Passkey 登录开始请求；`loginId` 缺省时由认证器发现式登录。
