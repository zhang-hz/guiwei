# Variable: ExportStatus

```ts
const ExportStatus: ZodEnum<{
  expired: "expired";
  failed: "failed";
  processing: "processing";
  queued: "queued";
  ready: "ready";
}>;
```

导出任务状态；`export_jobs.status`。产物链接短期有效，过期置 `expired`。
