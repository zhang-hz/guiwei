# Function: modelAssetUrl()

```ts
function modelAssetUrl(digest: string): string;
```

模型资产内容地址。

## Parameters

### digest

`string`

内容寻址摘要（`sha256:<hex>` 或裸 64 位十六进制）。

## Returns

`string`

配置公开基址时形如 `https://cdn.example/api/v1/cdn/model-assets/<sha256>`；
未配置时形如 `/api/v1/model-assets/<sha256>` 的同源私有地址。

## Remarks

URL 不含存储路径；公开能力 URL 由 API 的 CDN 路由提供无会话只读读取。
