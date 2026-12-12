# Function: computeEvaluationScore()

```ts
function computeEvaluationScore(details: ClayEvaluationDimensions): number;
```

计算服务端唯一总分。

## Parameters

### details

`ClayEvaluationDimensions`

九维 correct / wrong 详情。

## Returns

`number`

0–1 总分（四舍五入到 2 位小数）；模型不提供任何分数。
