# Variable: ExportJobResponse

```ts
const ExportJobResponse: ZodObject<{
  downloadUrl: ZodNullable<ZodString>;
  error: ZodNullable<ZodObject<{
     code: ZodString;
     message: ZodString;
  }, $strip>>;
  expiresAt: ZodNullable<ZodISODateTime>;
  exportJobId: ZodString;
  format: ZodEnum<{
     csv: "csv";
     json_zip: "json_zip";
  }>;
  progress: ZodNumber;
  rowCount: ZodNullable<ZodNumber>;
  stage: ZodNullable<ZodString>;
  status: ZodEnum<{
     expired: "expired";
     failed: "failed";
     processing: "processing";
     queued: "queued";
     ready: "ready";
  }>;
  taskJobId: ZodString;
}, $strip>;
```

导出任务状态响应；`taskJobId` 用于进度/SSE，`exportJobId` 用于状态与下载。
