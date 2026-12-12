# Variable: JobStatus

```ts
const JobStatus: ZodEnum<{
  canceled: "canceled";
  dead: "dead";
  done: "done";
  queued: "queued";
  running: "running";
}>;
```

异步任务状态；`jobs.status`。`queued` 是唯一排队状态，终态不可逆。
