# Function: createFailure()

```ts
function createFailure(
   code: 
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
  | "canceled", 
   message: string, 
   options?: {
  details?: JsonValue;
  retryable?: boolean;
  stage?: string;
}
): RunFailure;
```

由失败分类创建结构化失败。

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

### message

`string`

中文短摘要；调用方负责确保不含敏感信息。

### options?

可选覆盖项：`retryable` 覆盖默认重试性，`stage` 标注阶段，`details` 携带机器可读补充。

#### details?

[`JsonValue`](../type-aliases/JsonValue.md)

#### retryable?

`boolean`

#### stage?

`string`

## Returns

[`RunFailure`](../interfaces/RunFailure.md)

冻结的结构化失败对象。
