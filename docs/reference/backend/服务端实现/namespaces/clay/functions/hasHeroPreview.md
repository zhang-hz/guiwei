# Function: hasHeroPreview()

```ts
function hasHeroPreview(assets: readonly {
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
}[]): boolean;
```

判断资产清单是否含有发布所需的 hero 预览。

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

`boolean`

有 hero 预览返回 true。
