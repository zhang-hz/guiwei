# Variable: PairInspectResponse

```ts
const PairInspectResponse: ZodObject<{
  challengeExpiresAt: ZodISODateTime;
  challengeId: ZodString;
  expiresAt: ZodISODateTime;
  options: ZodRecord<ZodString, ZodUnknown>;
  pairId: ZodUUID;
  pcContext: ZodObject<{
     ipSummary: ZodNullable<ZodString>;
     label: ZodString;
     requestedAt: ZodISODateTime;
     userAgentSummary: ZodString;
  }, $strip>;
  userCode: ZodString;
}, $strip>;
```

手机校验二维码：响应（含 PC 上下文与一次 step-up 挑战）。
