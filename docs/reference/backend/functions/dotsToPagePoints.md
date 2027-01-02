# Function: dotsToPagePoints()

```ts
function dotsToPagePoints(dots: number): number;
```

dots 转 PDF 页面 pt（页面 = 标称 mm × 72/25.4）。

## Parameters

### dots

`number`

整数 dots。

## Returns

`number`

pt。

## Remarks

40×30 → 113.385827×85.039370pt；60×40 → 170.078740×113.385827pt（误差 0）。
