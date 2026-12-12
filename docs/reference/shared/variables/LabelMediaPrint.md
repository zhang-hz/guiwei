# Variable: LabelMediaPrint

```ts
const LabelMediaPrint: ZodObject<{
  heightCorrectionPermille: ZodDefault<ZodNumber>;
  heightMm: ZodNumber;
  widthCorrectionPermille: ZodDefault<ZodNumber>;
  widthMm: ZodNumber;
}, $strict>;
```

介质打印指引：宽高（mm，1 位小数）+ 校准修正（permille，-100..100）。
