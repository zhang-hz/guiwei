# Variable: PasskeyBeginResponse

```ts
const PasskeyBeginResponse: ZodObject<{
  challengeId: ZodString;
  expiresAt: ZodISODateTime;
  options: ZodRecord<ZodString, ZodUnknown>;
}, $strip>;
```

Passkey 登录开始响应。
