# Variable: AiCallStatus

```ts
const AiCallStatus: ZodEnum<{
  blocked: "blocked";
  disabled: "disabled";
  error: "error";
  ok: "ok";
  rate_limited: "rate_limited";
}>;
```

AI 调用结果；`ai_usage.status`。非 `ok` 也计入用量与成本审计。
