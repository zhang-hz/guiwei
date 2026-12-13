# Function: assertAssetInventory()

```ts
function assertAssetInventory(irAssetDigest: string, assets: readonly {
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
}[]): void;
```

校验 revision 资产清单结构：非空、角色合法、含且仅含一个 ir 项、ir 与清单一致、字段合法。

## Parameters

### irAssetDigest

`string`

IR 资产摘要。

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

`void`

## Throws

import('./errors.js').ModelLibraryError 结构非法时 422 `MODEL_ASSET_INVALID`。
