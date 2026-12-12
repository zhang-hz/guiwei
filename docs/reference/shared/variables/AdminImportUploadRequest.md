# Variable: AdminImportUploadRequest

```ts
const AdminImportUploadRequest: ZodObject<{
  filename: ZodString;
  sha256: ZodOptional<ZodString>;
  sizeBytes: ZodNumber;
}, $strict>;
```

创建导入上传会话请求（`POST /admin/items/import/uploads`）。

二段式上传：先声明大小/可选哈希，再 `PUT …/content` 写入字节流；服务端以实际字节数
与内容 SHA-256 裁决（声明值只用于提前拒绝，不构成信任）。
