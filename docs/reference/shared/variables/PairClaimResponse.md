# Variable: PairClaimResponse

```ts
const PairClaimResponse: ZodObject<{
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
}, $strict>;
```

用户码领取响应（字段与 [PairInspectResponse](PairInspectResponse.md) 同构）。

与扫码路径的差别只在「如何找到票据」：扫码用 qrSecret + userCode，用户码兜底只用 userCode；
后续批准必须使用本响应的 `challengeId`（一次性、绑定 pairId 与用户 id）。
