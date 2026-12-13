# Variable: AdminExportResponse

```ts
const AdminExportResponse: ZodObject<{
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
}, $strip> = ExportJobResponse;
```

管理端导出响应（复用导出任务状态 DTO）。
