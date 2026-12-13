# Variable: BulkItemsResponse

```ts
const BulkItemsResponse: ZodObject<{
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

批量物品操作响应（逐行结果，失败不吞行）。
