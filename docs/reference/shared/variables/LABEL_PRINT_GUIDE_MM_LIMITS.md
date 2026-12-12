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

打印指引宽高允许范围（mm，1 位小数）：由尺寸硬边界 × 校准修正上下限（±100‰）派生。

## Remarks

指引值是「标称 mm × (1 + permille/1000)」的校准后结果，因此 48mm 预设 +100‰
会得到 52.8mm、26.5mm 自定义 -100‰ 会得到 23.9mm。结构校验必须覆盖完整校准区间，
否则合法校准组合会在共享 Zod 层被拒（业务一致性由 `spec-policy` 的 ±0.05mm 派生值校验负责）。
