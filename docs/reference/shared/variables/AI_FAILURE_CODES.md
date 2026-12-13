# Variable: AI\_FAILURE\_CODES

```ts
const AI_FAILURE_CODES: readonly ["config_disabled", "permission_denied", "quota_exceeded", "rate_limited", "provider_timeout", "provider_error", "provider_refusal", "schema_invalid", "tool_failure", "validation_failed", "compile_failed", "render_failed", "review_rejected", "revision_limit", "gate_timeout", "publish_conflict", "determinism_failed", "budget_exceeded", "canceled"];
```

AI 执行失败分类码（统一分类；与 `model-and-ai` §11.1 一致，另含 §4.2 有界修订的 `revision_limit`）。

## Remarks

分类码不是 HTTP 错误码：它决定重试/回退/降级/终止路径，写入 `jobs.last_error`、`runs.error`
与 Harness 结构化失败；需要暴露为 Problem 时才经 [aiFailureErrorCode](../functions/aiFailureErrorCode.md) 映射到已注册错误码。
新增分类必须先改 `model-and-ai` §11.1（或本文件 TSDoc 注明的来源章节）再同步本表。
