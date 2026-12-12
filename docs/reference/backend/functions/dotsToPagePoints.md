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

40×30 → 113.385827×85.039370pt；45×30/48×40 同公式（误差 0）。
