# Variable: ModelBatchDetailView

```ts
const ModelBatchDetailView: ZodObject<{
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
  targets: ZodArray<ZodObject<{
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
  updatedAt: ZodISODateTime;
}, $strict>;
```

批次详情：批次本身 + 逐项 target 状态（工作台面板消费）。

约束：只返回执行者可见/可管理模型下的 target；终态与进行中 target 一并返回，
排序为 `createdAt ASC, id ASC`（批次内稳定的时间顺序）。批次不进入目录、不导出。
