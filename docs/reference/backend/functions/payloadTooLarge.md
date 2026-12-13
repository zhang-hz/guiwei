# Function: payloadTooLarge()

```ts
function payloadTooLarge(detail: string): MediaError;
```

请求体超过大小上限。

## Parameters

### detail

`string`

中文细节。

## Returns

[`MediaError`](../classes/MediaError.md)

413 `PAYLOAD_TOO_LARGE`。
