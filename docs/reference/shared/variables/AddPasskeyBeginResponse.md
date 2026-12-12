# Variable: AddPasskeyBeginResponse

```ts
const AddPasskeyBeginResponse: ZodObject<{
  challengeId: ZodString;
  expiresAt: ZodISODateTime;
  options: ZodRecord<ZodString, ZodUnknown>;
}, $strip>;
```

登录后添加 Passkey：开始响应（与登录 begin 同构，挑战 purpose=`passkey_add`）。
