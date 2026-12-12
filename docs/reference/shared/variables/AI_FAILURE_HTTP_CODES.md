# Variable: AI\_FAILURE\_HTTP\_CODES

```ts
const AI_FAILURE_HTTP_CODES: Readonly<Partial<Record<AiFailureCodeValue, ErrorCodeValue>>>;
```

失败分类到稳定 HTTP 错误码的映射（仅用于需要以 Problem+JSON 暴露的失败）。

## Remarks

未列出的分类（如 `canceled`、`provider_refusal`、`schema_invalid`、`tool_failure`、
`review_rejected`、`revision_limit`、`gate_timeout`）不直接映射为 HTTP 错误：
它们走降级响应或任务/Run 终态；其中 `canceled` 按 ADR-155 以 SSE `done` + `status=canceled` 表达。
