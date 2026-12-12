# Function: renderLabelCanvas()

```ts
function renderLabelCanvas(
   plan: LabelLayoutPlan, 
   matrix: LabelQrMatrix, 
   fonts: LabelFontContext, 
   scale?: LabelScale
): LabelCanvasResult;
```

把版式计划渲染到 canvas。

## Parameters

### plan

[`LabelLayoutPlan`](../interfaces/LabelLayoutPlan.md)

版式计划（坐标均为 1× dots）。

### matrix

[`LabelQrMatrix`](../interfaces/LabelQrMatrix.md)

QR 矩阵（v5-M 37×37）。

### fonts

[`LabelFontContext`](../interfaces/LabelFontContext.md)

字体上下文（必须已注册 canvas 字体）。

### scale?

[`LabelScale`](../type-aliases/LabelScale.md) = `1`

栅格化倍数：1/2/3（默认 1）。

## Returns

[`LabelCanvasResult`](../interfaces/LabelCanvasResult.md)

canvas 与像素尺寸。

## Remarks

2×/3× 是原生重绘：`setTransform(scale)` 后按同一逻辑坐标绘制，由 Skia 在目标分辨率
重新光栅化文字与矩形（禁止把 1× 位图放大）。
