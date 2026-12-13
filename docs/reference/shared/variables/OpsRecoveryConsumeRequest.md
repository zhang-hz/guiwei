# Variable: OpsRecoveryConsumeRequest

```ts
const OpsRecoveryConsumeRequest: ZodObject<{
  newPasskey: ZodOptional<ZodObject<{
     challengeId: ZodString;
     credential: ZodRecord<ZodString, ZodUnknown>;
  }, $strict>>;
  newPassword: ZodString;
  token: ZodString;
}, $strict>;
```

运维一次性恢复授权兑换请求（`POST /auth/recovery/ops/consume`）。

token 由离线 CLI 签发并只在终端显示一次；兑换时设置新密码、可选新 Passkey，
成功后吊销该账号全部旧会话。令牌错误/过期/已用统一 401 RECOVERY_CODE_INVALID。
