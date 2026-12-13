# Function: previewsFromAssets()

```ts
function previewsFromAssets(assets: readonly {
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
}[]): {
  assetDigest: string;
  contentUrl: string;
  view: "hero" | "front" | "right" | "back" | "left";
}[];
```

从资产清单派生详情预览列表（按 hero/front/right/back/left 顺序，缺失视图省略）。

## Parameters

### assets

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

资产清单。

## Returns

\{
  `assetDigest`: `string`;
  `contentUrl`: `string`;
  `view`: `"hero"` \| `"front"` \| `"right"` \| `"back"` \| `"left"`;
\}[]

预览列表。
