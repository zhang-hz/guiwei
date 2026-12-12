# Function: modelAssetUrl()

```ts
function modelAssetUrl(digest: string): string;
```

模型资产内容地址（同源、受鉴权）。

## Parameters

### digest

`string`

内容寻址摘要。

## Returns

`string`

形如 `/api/v1/model-assets/<sha256>` 的相对地址。
