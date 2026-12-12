# Variable: RegisterBeginRequest

```ts
const RegisterBeginRequest: ZodObject<{
  displayName: ZodOptional<ZodString>;
  inviteToken: ZodOptional<ZodString>;
  loginId: ZodOptional<ZodString>;
}, $strict>;
```

注册开始请求；`inviteToken` 存在时走受邀路径，否则在部署尚无家庭时进入 bootstrap。
