# Function: kindToFailureCode()

```ts
function kindToFailureCode(kind: ProviderErrorKind): 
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

Provider 错误分类 → 统一失败分类码。

## Parameters

### kind

[`ProviderErrorKind`](../type-aliases/ProviderErrorKind.md)

Provider 错误分类。

## Returns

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

统一失败分类码；内容拒绝映射 `provider_refusal`，非法响应映射 `schema_invalid`。
