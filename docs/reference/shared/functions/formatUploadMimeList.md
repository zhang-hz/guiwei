# Function: formatUploadMimeList()

```ts
function formatUploadMimeList(conjunction?: string): string;
```

生成上传 MIME 白名单的可读列表（如「JPEG、PNG、WebP 或 AVIF」）。

## Parameters

### conjunction?

`string` = `'或'`

最后一项前的连接词（默认「或」；服务端 415 文案与前端口径共用）。

## Returns

`string`

按 [UPLOAD\_MIME\_TYPES](../variables/UPLOAD_MIME_TYPES.md) 顺序拼接的展示列表。
