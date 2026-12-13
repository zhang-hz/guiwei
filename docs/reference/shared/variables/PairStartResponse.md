# Variable: PairStartResponse

```ts
const PairStartResponse: ZodObject<{
  expiresAt: ZodISODateTime;
  intervalSeconds: ZodNumber;
  pairId: ZodUUID;
  pollToken: ZodString;
  qrDataUrl: ZodString;
  qrPayload: ZodString;
  userCode: ZodString;
}, $strip>;
```

PC 扫码登录：开始配对响应（二维码与一次性轮询凭证只返回一次）。
