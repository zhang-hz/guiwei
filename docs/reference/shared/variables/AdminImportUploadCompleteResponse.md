# Variable: AdminImportUploadCompleteResponse

```ts
const AdminImportUploadCompleteResponse: ZodObject<{
  contentHash: ZodString;
  fileId: ZodString;
  filename: ZodString;
  sizeBytes: ZodNumber;
  uploadId: ZodUUID;
}, $strip>;
```

完成上传响应（`PUT …/content` 成功）。
