# Variable: ModelTargetView

```ts
const ModelTargetView: ZodObject<{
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
}, $strict>;
```

target 工作台视图。
