# Function: unsupportedFormat()

```ts
function unsupportedFormat(detail: string): MediaError;
```

格式不受支持（含 HEIC/HEIF 与声明 MIME 不符）。

## Parameters

### detail

`string`

中文细节；建议给出可转换格式提示。

## Returns

[`MediaError`](../classes/MediaError.md)

415 `UNSUPPORTED_FORMAT`。
