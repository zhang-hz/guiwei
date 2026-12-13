# Function: releaseAssetsOf()

```ts
function releaseAssetsOf(assets: readonly ModelRevisionAssetRow[]): {
  digest: string;
  mime: string;
  sizeBytes: number;
}[];
```

把 revision 资产行规范化为发行物资产项。

## Parameters

### assets

readonly [`ModelRevisionAssetRow`](../interfaces/ModelRevisionAssetRow.md)[]

revision 资产清单行。

## Returns

\{
  `digest`: `string`;
  `mime`: `string`;
  `sizeBytes`: `number`;
\}[]

全量资产项（同一摘要只列一次，大小与媒体类型取 revision 记录）。
