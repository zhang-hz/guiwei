# Variable: PairApproveRequest

```ts
const PairApproveRequest: ZodObject<{
  challengeId: ZodString;
  credential: ZodRecord<ZodString, ZodUnknown>;
  pairId: ZodUUID;
  qrSecret: ZodOptional<ZodString>;
  userCode: ZodString;
}, $strict>;
```

手机批准登录：请求体（pairId + userCode + 已完成的 step-up 断言）。
