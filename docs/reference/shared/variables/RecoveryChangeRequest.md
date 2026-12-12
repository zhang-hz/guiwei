# Variable: RecoveryChangeRequest

```ts
const RecoveryChangeRequest: ZodObject<{
  loginId: ZodString;
  newPasskey: ZodOptional<ZodObject<{
     challengeId: ZodString;
     credential: ZodRecord<ZodString, ZodUnknown>;
  }, $strict>>;
  newPassword: ZodString;
  recoveryCode: ZodString;
}, $strict>;
```

恢复码换新密码/新 Passkey 请求（幂等键必填）。
