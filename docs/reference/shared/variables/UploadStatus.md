# Variable: UploadStatus

```ts
const UploadStatus: ZodEnum<{
  aborted: "aborted";
  completed: "completed";
  expired: "expired";
  open: "open";
}>;
```

上传会话状态；`upload_sessions.status`，状态机见 [UPLOAD\_SESSION\_TRANSITIONS](UPLOAD_SESSION_TRANSITIONS.md)。
