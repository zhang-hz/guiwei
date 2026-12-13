# Variable: SseEventType

```ts
const SseEventType: ZodEnum<{
  done: "done";
  error: "error";
  progress: "progress";
}>;
```

SSE 事件类型；只承载任务/导出/模型进度与终态，不推送业务数据失效（ADR-147）。
