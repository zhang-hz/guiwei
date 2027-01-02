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

打印指引宽高允许范围（mm，1 位小数）：由两种支持尺寸 × 校准修正上下限（±100‰）派生。

## Remarks

指引值是「标称 mm × (1 + permille/1000)」的校准后结果；覆盖 40×30 与 60×40 的完整
校准区间：宽 36.0–66.0mm、高 27.0–44.0mm。具体尺寸的 ±10% 区间由 `spec-policy` 的
±0.05mm 派生值校验按模板尺寸拦截，共享结构层保留两尺寸的并集范围。
