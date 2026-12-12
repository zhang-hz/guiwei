# Variable: AI\_FAILURE\_CODES

```ts
const AI_FAILURE_CODES: readonly ["config_disabled", "permission_denied", "quota_exceeded", "rate_limited", "provider_timeout", "provider_error", "provider_refusal", "schema_invalid", "tool_failure", "validation_failed", "compile_failed", "render_failed", "review_rejected", "revision_limit", "gate_timeout", "publish_conflict", "determinism_failed", "budget_exceeded", "canceled"];
```

全部 AI 执行失败分类码。

## Remarks

取值与实现级设计 §11.1 的分类表一一对应；`revision_limit` 用于生产 Run 的修订次数上限
（§4.2「修订有界」），其余码不得改语义或改名。新增分类必须先改共享契约与知识文档。
