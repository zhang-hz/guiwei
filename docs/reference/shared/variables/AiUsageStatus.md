# Variable: AiUsageStatus

```ts
const AiUsageStatus: ZodEnum<{
  blocked: "blocked";
  disabled: "disabled";
  error: "error";
  ok: "ok";
  rate_limited: "rate_limited";
}> = AiCallStatus;
```

AI 调用状态（用量审计中的结果分类）。
