# Function: uploadStateInvalid()

```ts
function uploadStateInvalid(detail: string): MediaError;
```

上传会话状态非法（已完成/已取消/已过期/非本人）。

## Parameters

### detail

`string`

中文细节。

## Returns

[`MediaError`](../classes/MediaError.md)

409 `UPLOAD_STATE_INVALID`。
