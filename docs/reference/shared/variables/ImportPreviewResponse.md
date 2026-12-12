# Variable: ImportPreviewResponse

```ts
const ImportPreviewResponse: ZodObject<{
  columns: ZodArray<ZodString>;
  contentHash: ZodString;
  diff: ZodRecord<ZodString, ZodUnknown>;
  errors: ZodArray<ZodObject<{
     field: ZodString;
     message: ZodString;
     row: ZodNumber;
  }, $strip>>;
  invalidRows: ZodNumber;
  mapping: ZodArray<ZodObject<{
     note: ZodNullable<ZodString>;
     source: ZodString;
     target: ZodNullable<ZodString>;
  }, $strip>>;
  rowCount: ZodNumber;
  sampleRows: ZodArray<ZodRecord<ZodString, ZodString>>;
  validRows: ZodNumber;
  warnings: ZodArray<ZodObject<{
     field: ZodString;
     message: ZodString;
     row: ZodNumber;
  }, $strip>>;
}, $strip>;
```

导入预览响应（P1 边界 CSV 导入：先 dry-run 差异报告，不写业务数据）。
