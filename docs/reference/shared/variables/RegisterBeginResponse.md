# Variable: RegisterBeginResponse

```ts
const RegisterBeginResponse: ZodObject<{
  bootstrap: ZodBoolean;
  challengeId: ZodString;
  expiresAt: ZodISODateTime;
  options: ZodRecord<ZodString, ZodUnknown>;
}, $strip>;
```

注册开始响应；`bootstrap=true` 表示首家庭初始化路径。
