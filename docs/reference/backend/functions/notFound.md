# Function: notFound()

```ts
function notFound(detail?: string): MediaError;
```

资源不存在（含跨家庭/跨用户，统一 404 不泄露存在性）。

## Parameters

### detail?

`string` = `'资源不存在或不可访问'`

中文细节。

## Returns

[`MediaError`](../classes/MediaError.md)

404 `NOT_FOUND`。
