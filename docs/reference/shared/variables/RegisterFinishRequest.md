# Variable: RegisterFinishRequest

```ts
const RegisterFinishRequest: ZodObject<{
  challengeId: ZodString;
  credential: ZodRecord<ZodString, ZodUnknown>;
  displayName: ZodString;
  loginId: ZodString;
  password: ZodString;
}, $strict>;
```

注册完成请求（Passkey 凭证 + 账号信息）。
