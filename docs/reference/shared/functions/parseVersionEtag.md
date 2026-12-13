# Function: parseVersionEtag()

```ts
function parseVersionEtag(etag: string): number | null;
```

解析 `If-Match` / `ETag` 中的版本号。

## Parameters

### etag

`string`

请求或响应头值，例如 `W/"7"`。

## Returns

`number` \| `null`

版本号；格式不合法时返回 `null`（由调用方映射 428/409）。
