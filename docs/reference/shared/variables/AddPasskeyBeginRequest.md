# Variable: AddPasskeyBeginRequest

```ts
const AddPasskeyBeginRequest: ZodObject<{
  currentPassword: ZodOptional<ZodString>;
}, $strict>;
```

登录后添加 Passkey：开始请求。

端点引用：`POST /auth/passkeys/begin`（需已登录 + step-up）。
`currentPassword` 仅在会话没有新鲜 Passkey step-up 时用于重验，验证成功即写入会话 step-up。
