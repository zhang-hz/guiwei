# Function: resolveEvaluationDecision()

```ts
function resolveEvaluationDecision(details: ClayEvaluationDimensions): "approved" | "rejected" | "changes_requested";
```

由服务端规则推导最终决定（模型不提供 decision）。

## Parameters

### details

`ClayEvaluationDimensions`

九维 correct / wrong 详情。

## Returns

`"approved"` \| `"rejected"` \| `"changes_requested"`

任一 critical → rejected；硬维度有 major → changes_requested；
否则总分 ≥ 0.75 → approved；其余 changes_requested。
