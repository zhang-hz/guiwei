# Variable: InviteAcceptRequest

```ts
const InviteAcceptRequest: ZodObject<{
  challengeId: ZodOptional<ZodString>;
  credential: ZodOptional<ZodRecord<ZodString, ZodUnknown>>;
  displayName: ZodOptional<ZodString>;
  loginId: ZodOptional<ZodString>;
  password: ZodOptional<ZodString>;
}, $strict>;
```

受邀接受请求：合并注册、凭证、成员与会话；新用户必须提供 Passkey 凭证。
