# Function: resolvableAssetShas()

```ts
function resolvableAssetShas(assets: readonly {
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
}[]): readonly string[];
```

列出需要解析媒体文件的资产摘要（IR 资产按迁移缺口不参与目录完整性判定）。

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

readonly `string`[]

去重后的 sha256 十六进制集合（不含 ir）。
