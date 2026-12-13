# Function: mediaForbidden()

```ts
function mediaForbidden(detail?: string): MediaError;
```

角色/权限不足。

## Parameters

### detail?

`string` = `'当前角色不允许该操作'`

中文细节。

## Returns

[`MediaError`](../classes/MediaError.md)

403 `FORBIDDEN`。
