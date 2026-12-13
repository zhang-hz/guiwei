# Function: modelStatusOf()

```ts
function modelStatusOf(model: Pick<ModelRow, "cover_asset_digest" | "current_revision_digest">): "draft" | "published";
```

派生模型状态（没有数据库状态列）。

## Parameters

### model

`Pick`\<[`ModelRow`](../interfaces/ModelRow.md), `"cover_asset_digest"` \| `"current_revision_digest"`\>

模型行。

## Returns

`"draft"` \| `"published"`

有当前指针为 published，否则 draft。
