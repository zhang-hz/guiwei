# Variable: ImportApplyResponse

```ts
const ImportApplyResponse: ZodObject<{
  batchId: ZodString;
  contentHash: ZodString;
  failed: ZodNumber;
  items: ZodArray<ZodObject<{
     code: ZodNullable<ZodString>;
     index: ZodNumber;
     itemId: ZodString;
     message: ZodNullable<ZodString>;
     ok: ZodBoolean;
     version: ZodNullable<ZodNumber>;
  }, $strip>>;
  requestId: ZodString;
  succeeded: ZodNumber;
  total: ZodNumber;
}, $strip>;
```

导入应用响应（逐行结果 + 批次 id，供回滚与审计定位）。
