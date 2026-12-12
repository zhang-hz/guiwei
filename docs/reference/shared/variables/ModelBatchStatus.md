# Variable: ModelBatchStatus

```ts
const ModelBatchStatus: ZodEnum<{
  cancelled: "cancelled";
  done: "done";
  failed: "failed";
  open: "open";
  running: "running";
}>;
```

工作台 batch 状态；由 target 汇总推进。
