# Function: heroPreviewUrl()

```ts
function heroPreviewUrl(revision: Pick<ModelRevisionRow, "assets">): string | null;
```

从 revision 资产中取 hero 预览地址（目录 coverUrl 缺省）。

## Parameters

### revision

`Pick`\<[`ModelRevisionRow`](../interfaces/ModelRevisionRow.md), `"assets"`\>

当前 revision 行。

## Returns

`string` \| `null`

内容地址或 null。
