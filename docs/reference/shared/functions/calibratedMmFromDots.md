# Function: calibratedMmFromDots()

```ts
function calibratedMmFromDots(dots: number, correctionPermille: number): number;
```

尺寸 dots + 校准修正 → 打印指引毫米（1 位小数）。

## Parameters

### dots

`number`

布局尺寸（整数 dots）。

### correctionPermille

`number`

校准修正（千分比，-100..100，即 ±10%）。

## Returns

`number`

指引中输入给打印 App 的毫米值（1 位小数）。

## Remarks

与 [nominalMmFromDots](nominalMmFromDots.md) 的关系：`dots=320, permille=0 → 40`；
`dots=320, permille=50 → 42`（40 × 1.05）。
