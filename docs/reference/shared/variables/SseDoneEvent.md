# Variable: SseDoneEvent

```ts
const SseDoneEvent: ZodObject<{
  jobId: ZodString;
  progress: ZodNumber;
  result: ZodOptional<ZodRecord<ZodString, ZodUnknown>>;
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

SSE `done` 事件数据；终态事件后服务端关闭连接。
