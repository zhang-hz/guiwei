# Variable: UploadPartResponse

```ts
const UploadPartResponse: ZodObject<{
  partNo: ZodNumber;
  receivedBytes: ZodNumber;
  uploadId: ZodString;
}, $strip>;
```

分片上传响应（P1 边界；首版仅 `api_stream`）。
