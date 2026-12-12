# Function: isRetryableFailureCode()

```ts
function isRetryableFailureCode(code: 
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
  | "canceled"): boolean;
```

判断失败分类默认可重试性。

## Parameters

### code

  \| `"config_disabled"`
  \| `"permission_denied"`
  \| `"quota_exceeded"`
  \| `"rate_limited"`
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
  \| `"canceled"`

失败分类码。

## Returns

`boolean`

该分类在 Provider/工具层面的默认可重试性；业务侧仍可按 Profile 收紧，但不得放宽内容拒绝等不可重试分类。
