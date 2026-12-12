# Variable: ImportTemplateResponse

```ts
const ImportTemplateResponse: ZodObject<{
  columns: ZodArray<ZodObject<{
     description: ZodString;
     example: ZodString;
     name: ZodString;
     required: ZodBoolean;
  }, $strip>>;
  encoding: ZodLiteral<"utf-8">;
  maxBytes: ZodNumber;
  maxRows: ZodNumber;
  notes: ZodArray<ZodString>;
  sampleCsv: ZodString;
  version: ZodNumber;
}, $strip>;
```

CSV 导入模板响应（物品侧映射/样例/限制；上传由导入上传端点负责）。
