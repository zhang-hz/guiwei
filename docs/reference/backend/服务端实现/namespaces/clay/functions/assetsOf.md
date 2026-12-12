# Function: assetsOf()

```ts
function assetsOf(assets: readonly ModelRevisionAssetRow[]): readonly {
  digest: string;
  mime: string;
  ordinal: number;
  role:   | "preview_hero"
     | "preview_front"
     | "preview_right"
     | "preview_back"
     | "preview_left"
     | "cover"
     | "evidence"
     | "ir";
  sizeBytes: number;
}[];
```

把数据库资产清单（JSON）规范化为共享 DTO 资产数组。

## Parameters

### assets

readonly [`ModelRevisionAssetRow`](../interfaces/ModelRevisionAssetRow.md)[]

数据库 JSON 资产清单。

## Returns

readonly \{
  `digest`: `string`;
  `mime`: `string`;
  `ordinal`: `number`;
  `role`:   \| `"preview_hero"`
     \| `"preview_front"`
     \| `"preview_right"`
     \| `"preview_back"`
     \| `"preview_left"`
     \| `"cover"`
     \| `"evidence"`
     \| `"ir"`;
  `sizeBytes`: `number`;
\}[]

共享 DTO 资产数组。
