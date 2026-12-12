# Variable: ChangePasswordRequest

```ts
const ChangePasswordRequest: ZodUnion<readonly [ZodObject<{
  currentPassword: ZodString;
  newPassword: ZodString;
}, $strict>, ZodObject<{
  newPassword: ZodString;
  recoveryCode: ZodString;
}, $strict>, ZodObject<{
  newPassword: ZodString;
}, $strict>]>;
```

修改密码请求（二选一验证当前身份）：当前密码或一次性恢复码 + 新密码。

端点引用：`POST /auth/password/change`。成功后必须吊销除当前会话外的其它会话（204）。
两种验证方式互斥，同体同时出现两种方式按 422 处理。
