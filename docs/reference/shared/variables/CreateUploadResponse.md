# Variable: CreateUploadResponse

```ts
const CreateUploadResponse: ZodObject<{
  contentUrl: ZodString;
  expiresAt: ZodISODateTime;
  maxBytes: ZodNumber;
  mode: ZodLiteral<"api_stream">;
  uploadId: ZodString;
}, $strip>;
```

上传会话创建响应（201）；客户端随后向 `contentUrl` 流式发送字节。
