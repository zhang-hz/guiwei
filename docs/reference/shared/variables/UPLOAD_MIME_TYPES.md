# Variable: UPLOAD\_MIME\_TYPES

```ts
const UPLOAD_MIME_TYPES: readonly ["image/jpeg", "image/png", "image/webp", "image/avif"];
```

上传允许的 MIME 类型（单一事实源；ADR-158：首版不支持 HEIC/HEIF）。

## Remarks

`CreateUploadRequest.mime` 由本常量派生；前端本地预检与服务端错误文案应引用同一常量，
禁止手写第二套白名单。新增格式必须先改 ADR/文档，再同步本常量与解码实现。
