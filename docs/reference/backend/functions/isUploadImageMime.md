# Function: isUploadImageMime()

```ts
function isUploadImageMime(mime: string): mime is "image/jpeg" | "image/png" | "image/webp" | "image/avif";
```

判断 MIME 是否在上传白名单内。

## Parameters

### mime

`string`

MIME 字符串。

## Returns

mime is "image/jpeg" \| "image/png" \| "image/webp" \| "image/avif"

在白名单内时返回 true。
