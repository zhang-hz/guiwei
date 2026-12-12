# Function: pickCoverDigest()

```ts
function pickCoverDigest(model: Pick<ModelRow, "cover_asset_digest">, revision: 
  | Pick<ModelRevisionRow, "assets">
  | null): string | null;
```

选择目录/详情封面：显式封面优先，否则当前 revision 的 hero 预览。

## Parameters

### model

`Pick`\<[`ModelRow`](../interfaces/ModelRow.md), `"cover_asset_digest"`\>

模型行。

### revision

  \| `Pick`\<[`ModelRevisionRow`](../interfaces/ModelRevisionRow.md), `"assets"`\>
  \| `null`

当前 revision 行；草稿为 null。

## Returns

`string` \| `null`

封面内容摘要或 null。
