# Function: mediaConflict()

```ts
function mediaConflict(detail: string): MediaError;
```

资源冲突（如跨家庭相同内容）。

## Parameters

### detail

`string`

中文细节；不得包含另一家庭的 fileId。

## Returns

[`MediaError`](../classes/MediaError.md)

409 `CONFLICT`。
