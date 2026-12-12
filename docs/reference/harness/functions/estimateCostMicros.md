# Function: estimateCostMicros()

```ts
function estimateCostMicros(usage: LlmUsage, pricing: ModelPricing): number;
```

估算单次调用成本（微单位）。

## Parameters

### usage

[`LlmUsage`](../interfaces/LlmUsage.md)

该次用量。

### pricing

[`ModelPricing`](../interfaces/ModelPricing.md)

模型单价；未配置时使用 [ZERO\_PRICING](../variables/ZERO_PRICING.md)。

## Returns

`number`

四舍五入到微单位的成本，非负整数；写入 `ai_usage.estimated_cost_micros` 与 Run 预算。
