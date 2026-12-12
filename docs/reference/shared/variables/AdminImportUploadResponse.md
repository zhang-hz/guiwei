# Variable: AdminImportUploadResponse

```ts
const AdminImportUploadResponse: ZodObject<{
  contentUrl: ZodString;
  expiresAt: ZodISODateTime;
  maxBytes: ZodNumber;
  mime: ZodLiteral<"text/csv">;
  uploadId: ZodUUID;
}, $strip>;
```

创建导入上传会话响应（201）。
