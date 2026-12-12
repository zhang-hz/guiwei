# Variable: UPLOAD\_SESSION\_TRANSITIONS

```ts
const UPLOAD_SESSION_TRANSITIONS: TransitionMap<UploadStatus>;
```

上传会话迁移：`open` 只能进入三个互斥终态；`complete` 在事务内校验哈希后置 `completed`。
