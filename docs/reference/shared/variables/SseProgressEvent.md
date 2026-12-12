# Variable: SseProgressEvent

```ts
const SseProgressEvent: ZodObject<{
  jobId: ZodString;
  message: ZodOptional<ZodString>;
  progress: ZodNumber;
  stage: ZodNullable<ZodString>;
  status: ZodEnum<{
     canceled: "canceled";
     dead: "dead";
     done: "done";
     queued: "queued";
     running: "running";
  }>;
}, $strip>;
```

SSE `progress` 事件数据；`stage` 仅用于展示，不参与状态判定。
