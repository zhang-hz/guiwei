# Variable: RotateRecoveryCodesRequest

```ts
const RotateRecoveryCodesRequest: ZodUnion<readonly [ZodObject<{
  password: ZodString;
}, $strict>, ZodObject<{
  recoveryCode: ZodString;
}, $strict>]>;
```

恢复码轮换请求（二选一验证当前身份）：当前密码或当前有效恢复码。

端点引用：`POST /auth/recovery-codes/rotate`。成功后旧恢复码全部失效并返回新 10 组明文；
不自动吊销会话（需要强制登出用 `POST /auth/sessions/revoke-all`）。
