# Variable: ModelRunStatus

```ts
const ModelRunStatus: ZodEnum<{
  cancelled: "cancelled";
  failed: "failed";
  queued: "queued";
  running: "running";
  succeeded: "succeeded";
}>;
```

Run 状态；每个 target 至多一个 run（0..1），重试是新建 target+run。
