# Variable: ImportRollbackResponse

```ts
const ImportRollbackResponse: ZodObject<{
  batchId: ZodString;
  items: ZodArray<ZodObject<{
     code: ZodNullable<ZodString>;
     itemId: ZodString;
     message: ZodNullable<ZodString>;
     ok: ZodBoolean;
  }, $strip>>;
  requestId: ZodString;
  rolledBack: ZodNumber;
  skipped: ZodNumber;
  status: ZodEnum<{
     partially_rolled_back: "partially_rolled_back";
     rolled_back: "rolled_back";
  }>;
  total: ZodNumber;
}, $strip>;
```

导入回滚响应（逐行结果；只回滚批次创建且导入后未被修改的物品）。
