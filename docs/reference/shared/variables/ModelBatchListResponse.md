# Variable: ModelBatchListResponse

```ts
const ModelBatchListResponse: ZodObject<{
  hasMore: ZodBoolean;
  items: ZodArray<ZodObject<{
     createdAt: ZodISODateTime;
     createdBy: ZodNullable<ZodUUID>;
     id: ZodUUID;
     name: ZodString;
     status: ZodEnum<{
        cancelled: "cancelled";
        done: "done";
        failed: "failed";
        open: "open";
        running: "running";
     }>;
     updatedAt: ZodISODateTime;
  }, $strict>>;
  nextCursor: ZodNullable<ZodString>;
  total: ZodOptional<ZodNumber>;
}, $strip>;
```

batch 列表响应。
