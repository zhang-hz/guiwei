# Variable: LabelPrintSummary

```ts
const LabelPrintSummary: ZodObject<{
  exportCount: ZodNumber;
  lastExportedAt: ZodNullable<ZodISODateTime>;
  stuckAt: ZodNullable<ZodISODateTime>;
}, $strip>;
```

打印摘要：导出次数 + 最近导出/贴好时间（服务端计算）。
