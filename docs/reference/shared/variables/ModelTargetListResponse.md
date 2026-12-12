# Variable: ModelTargetListResponse

```ts
const ModelTargetListResponse: ZodObject<{
  hasMore: ZodBoolean;
  items: ZodArray<ZodObject<{
     batchId: ZodNullable<ZodUUID>;
     createdAt: ZodISODateTime;
     createdBy: ZodNullable<ZodUUID>;
     id: ZodUUID;
     itemId: ZodNullable<ZodUUID>;
     modelId: ZodUUID;
     spec: ZodRecord<ZodString, ZodUnknown>;
     status: ZodEnum<{
        cancelled: "cancelled";
        done: "done";
        failed: "failed";
        queued: "queued";
        review_pending: "review_pending";
        running: "running";
     }>;
     updatedAt: ZodISODateTime;
  }, $strict>>;
  nextCursor: ZodNullable<ZodString>;
  total: ZodOptional<ZodNumber>;
}, $strip>;
```

target 列表响应。
