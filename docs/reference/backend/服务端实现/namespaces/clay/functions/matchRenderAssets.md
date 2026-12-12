# Function: matchRenderAssets()

```ts
function matchRenderAssets(files: readonly FileRow[]): MatchedAssets | null;
```

在既有文件列表中匹配完整资产集（thumb + 4 技术视角；hero 可选）。

## Parameters

### files

readonly [`FileRow`](../../../../interfaces/FileRow.md)[]

按 derivativeKey 查到的文件行。

## Returns

[`MatchedAssets`](../interfaces/MatchedAssets.md) \| `null`

完整资产集；不完整返回 null（需要重渲/补写）。
