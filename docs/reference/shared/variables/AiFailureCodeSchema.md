# Variable: AiFailureCodeSchema

```ts
const AiFailureCodeSchema: ZodEnum<{
  budget_exceeded: "budget_exceeded";
  canceled: "canceled";
  compile_failed: "compile_failed";
  config_disabled: "config_disabled";
  determinism_failed: "determinism_failed";
  gate_timeout: "gate_timeout";
  permission_denied: "permission_denied";
  provider_error: "provider_error";
  provider_refusal: "provider_refusal";
  provider_timeout: "provider_timeout";
  publish_conflict: "publish_conflict";
  quota_exceeded: "quota_exceeded";
  rate_limited: "rate_limited";
  render_failed: "render_failed";
  review_rejected: "review_rejected";
  revision_limit: "revision_limit";
  schema_invalid: "schema_invalid";
  tool_failure: "tool_failure";
  validation_failed: "validation_failed";
}>;
```

AI 执行失败分类码的 Zod 枚举（与 `AI_FAILURE_CODES` 同源）。
