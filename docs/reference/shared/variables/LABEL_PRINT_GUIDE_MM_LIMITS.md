# Variable: LABEL\_PRINT\_GUIDE\_MM\_LIMITS

```ts
const LABEL_PRINT_GUIDE_MM_LIMITS: Readonly<{
  heightMm: Readonly<{
     max: number;
     min: number;
  }>;
  widthMm: Readonly<{
     max: number;
     min: number;
  }>;
}>;
```

打印指引宽高允许范围（mm，1 位小数）：由 60×40 尺寸 × 校准修正上下限（±100‰）派生。

## Remarks

指引值是「标称 mm × (1 + permille/1000)」的校准后结果，合法区间为宽 54.0–66.0mm、
高 36.0–44.0mm。结构校验必须覆盖完整校准区间，否则合法校准组合会在共享 Zod 层被拒
（业务一致性由 `spec-policy` 的 ±0.05mm 派生值校验负责）。
