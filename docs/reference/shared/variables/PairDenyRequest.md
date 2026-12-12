# Variable: PairDenyRequest

```ts
const PairDenyRequest: ZodObject<{
  pairId: ZodUUID;
  qrSecret: ZodOptional<ZodString>;
  userCode: ZodString;
}, $strict>;
```

手机拒绝登录：请求体（绑定 userCode，避免任意会话拒绝他人票据）。

扫码路径同时携带 `qrSecret`；用户码兜底路径仅携带 `pairId + userCode`。
