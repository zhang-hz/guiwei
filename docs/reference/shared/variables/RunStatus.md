# Variable: RunStatus

```ts
const RunStatus: ZodEnum<{
  canceled: "canceled";
  done: "done";
  failed: "failed";
  queued: "queued";
  running: "running";
  waiting_human: "waiting_human";
}>;
```

AI 运行状态；`runs.status`。`waiting_human` 仅生产 Run。
