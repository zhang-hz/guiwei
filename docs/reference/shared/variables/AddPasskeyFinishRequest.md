# Variable: AddPasskeyFinishRequest

```ts
const AddPasskeyFinishRequest: ZodObject<{
  challengeId: ZodString;
  credential: ZodRecord<ZodString, ZodUnknown>;
  label: ZodOptional<ZodString>;
}, $strict>;
```

登录后添加 Passkey：完成请求。
