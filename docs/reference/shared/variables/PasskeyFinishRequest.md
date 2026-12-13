# Variable: PasskeyFinishRequest

```ts
const PasskeyFinishRequest: ZodObject<{
  challengeId: ZodString;
  credential: ZodRecord<ZodString, ZodUnknown>;
}, $strict>;
```

Passkey 登录完成请求。
