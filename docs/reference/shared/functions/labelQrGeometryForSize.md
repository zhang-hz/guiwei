# Function: labelQrGeometryForSize()

```ts
function labelQrGeometryForSize(widthDots: number, heightDots: number): LabelQrGeometry | null;
```

按标签画布尺寸解析 QR 几何。

## Parameters

### widthDots

`number`

标签宽（dots）。

### heightDots

`number`

标签高（dots）。

## Returns

[`LabelQrGeometry`](../interfaces/LabelQrGeometry.md) \| `null`

该尺寸的 QR 几何；非支持尺寸返回 `null`。

## Remarks

40×30 → 3 dots/模块、盒 123 dots；60×40 → 5 dots/模块、盒 205 dots。
载荷上限、版本与纠错级别不随尺寸变化（v5-Q / 60 字节）。
