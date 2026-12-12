# Variable: PairClaimRequest

```ts
const PairClaimRequest: ZodObject<{
  userCode: ZodString;
}, $strict>;
```

手机用户码领取请求（`POST /auth/pair/claim`；相机被拒或无法扫码时使用）。

用户码是 8 位 Base32（展示形 `ABCD-EFGH`），只在 pending 票据内唯一、5 分钟 TTL；
领取成功返回与扫码 inspect 相同形状的 PC 上下文与一次性 step-up 挑战（purpose=device_approve）。
领取本身会写审计与失败计数，服务端按会话 + IP 限流，防止枚举用户码。
