# Variable: UploadStatusResponse

```ts
const UploadStatusResponse: ZodObject<{
  expiresAt: ZodISODateTime;
  receivedBytes: ZodNumber;
  status: ZodEnum<{
     aborted: "aborted";
     completed: "completed";
     expired: "expired";
     open: "open";
  }>;
  uploadId: ZodString;
}, $strip>;
```

上传会话状态响应。
