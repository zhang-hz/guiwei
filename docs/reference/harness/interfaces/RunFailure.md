# Interface: RunFailure

结构化失败。

## Remarks

`message` 是面向运维/模型的中文短摘要（不含上游原文与敏感数据），`details` 只放机器可读标量或
小的结构化摘要（如 `finishReason`、`httpStatus`、`retryAfterMs`、`fieldPaths`）。

## Properties

### code

```ts
readonly code: 
  | "config_disabled"
  | "permission_denied"
  | "quota_exceeded"
  | "rate_limited"
  | "provider_timeout"
  | "provider_error"
  | "provider_refusal"
  | "schema_invalid"
  | "tool_failure"
  | "validation_failed"
  | "compile_failed"
  | "render_failed"
  | "review_rejected"
  | "revision_limit"
  | "gate_timeout"
  | "publish_conflict"
  | "determinism_failed"
  | "budget_exceeded"
  | "canceled";
```

失败分类码；决定重试、回退与降级路径。

***

### details?

```ts
readonly details?: JsonValue;
```

机器可读补充信息（短标量、字段路径、状态码）；不得承载正文。

***

### message

```ts
readonly message: string;
```

中文短摘要；不得包含密钥、上游原始响应或 Prompt 全文。

***

### retryable

```ts
readonly retryable: boolean;
```

是否允许上层按策略重试；等于分类默认可重试性时可省略。

***

### stage?

```ts
readonly stage?: string;
```

失败发生阶段；由上层流程（authoring/rendering/…）注入，Harness 内核不解释取值。
