# Variable: UploadMode

```ts
const UploadMode: ZodEnum<{
  api_resumable: "api_resumable";
  api_stream: "api_stream";
  presigned: "presigned";
}>;
```

上传模式；`upload_sessions.mode`。首版只实现 `api_stream`，其余为扩展点。
