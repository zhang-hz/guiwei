# Function: labelLayoutMetricsFor()

```ts
function labelLayoutMetricsFor(widthDots: number, heightDots: number): LabelLayoutMetrics | null;
```

解析指定标签尺寸的版式几何。

## Parameters

### widthDots

`number`

画布宽（dots）。

### heightDots

`number`

画布高（dots）。

## Returns

[`LabelLayoutMetrics`](../interfaces/LabelLayoutMetrics.md) \| `null`

版式几何；非支持尺寸返回 `null`。
