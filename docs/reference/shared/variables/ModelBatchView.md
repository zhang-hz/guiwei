# Variable: ModelBatchView

```ts
const ModelBatchView: ZodObject<{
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
}, $strict>;
```

batch 工作台视图。
