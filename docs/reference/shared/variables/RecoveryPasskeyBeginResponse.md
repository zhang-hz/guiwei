# Variable: RecoveryPasskeyBeginResponse

```ts
const RecoveryPasskeyBeginResponse: ZodObject<{
  challengeId: ZodString;
  expiresAt: ZodISODateTime;
  options: ZodRecord<ZodString, ZodUnknown>;
}, $strip>;
```

恢复码换新 Passkey 开始响应（与注册 begin 同构；挑战 purpose 固定为 `recovery`）。
