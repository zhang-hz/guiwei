# Variable: AdminImportUploadStatusResponse

```ts
const AdminImportUploadStatusResponse: ZodObject<{
  completedAt: ZodNullable<ZodISODateTime>;
  contentHash: ZodNullable<ZodString>;
  declaredSizeBytes: ZodNumber;
  expiresAt: ZodISODateTime;
  fileId: ZodNullable<ZodString>;
  filename: ZodString;
  receivedBytes: ZodNumber;
  status: ZodEnum<{
     aborted: "aborted";
     completed: "completed";
     consumed: "consumed";
     expired: "expired";
     open: "open";
  }>;
  uploadId: ZodUUID;
}, $strip>;
```

导入上传状态（`GET /admin/items/import/uploads/:uploadId`）。
