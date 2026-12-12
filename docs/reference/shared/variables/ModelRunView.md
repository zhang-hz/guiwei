# Variable: ModelRunView

```ts
const ModelRunView: ZodObject<{
  cancelRequested: ZodBoolean;
  createdAt: ZodISODateTime;
  errorCode: ZodOptional<ZodString>;
  errorSummary: ZodOptional<ZodString>;
  evaluation: ZodOptional<ZodRecord<ZodString, ZodUnknown>>;
  finishedAt: ZodNullable<ZodISODateTime>;
  id: ZodUUID;
  modelId: ZodUUID;
  previewRefs: ZodOptional<ZodArray<ZodString>>;
  stage: ZodOptional<ZodString>;
  startedAt: ZodNullable<ZodISODateTime>;
  status: ZodEnum<{
     cancelled: "cancelled";
     failed: "failed";
     queued: "queued";
     running: "running";
     succeeded: "succeeded";
  }>;
  targetId: ZodUUID;
  waitingReason: ZodOptional<ZodString>;
}, $strict>;
```

Run 工作台视图；阶段/等待原因/预览引用来自内容生产链只读端口。
