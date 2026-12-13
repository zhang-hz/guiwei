# Function: isRetryableAiFailure()

```ts
function isRetryableAiFailure(code: 
  | "canceled"
  | "rate_limited"
  | "config_disabled"
  | "permission_denied"
  | "quota_exceeded"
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
  | "budget_exceeded"): boolean;
```

判断失败分类默认可重试性。

## Parameters

### code

  \| `"canceled"`
  \| `"rate_limited"`
  \| `"config_disabled"`
  \| `"permission_denied"`
  \| `"quota_exceeded"`
  \| `"provider_timeout"`
  \| `"provider_error"`
  \| `"provider_refusal"`
  \| `"schema_invalid"`
  \| `"tool_failure"`
  \| `"validation_failed"`
  \| `"compile_failed"`
  \| `"render_failed"`
  \| `"review_rejected"`
  \| `"revision_limit"`
  \| `"gate_timeout"`
  \| `"publish_conflict"`
  \| `"determinism_failed"`
  \| `"budget_exceeded"`

失败分类码。

## Returns

`boolean`

默认可重试时返回 `true`。
