# Variable: UPLOAD\_MIME\_LABELS

```ts
const UPLOAD_MIME_LABELS: Readonly<Record<UploadMime, string>>;
```

上传 MIME 类型的展示名（前端预检错误文案与服务端 415 文案共用，避免文案漂移）。

## Remarks

键集合由 [UploadMime](../type-aliases/UploadMime.md) 静态约束；新增格式必须同时补 `UPLOAD_MIME_TYPES` 与本表，
否则类型检查会失败。展示名只用于用户可读文案，不参与协议判断。
