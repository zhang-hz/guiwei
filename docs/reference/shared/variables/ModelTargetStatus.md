# Variable: ModelTargetStatus

```ts
const ModelTargetStatus: ZodEnum<{
  cancelled: "cancelled";
  done: "done";
  failed: "failed";
  queued: "queued";
  review_pending: "review_pending";
  running: "running";
}>;
```

工作台 target 状态；终态为 done/failed/cancelled。
