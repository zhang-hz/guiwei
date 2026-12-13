# Function: loadVerifiedLabelFontAssets()

```ts
function loadVerifiedLabelFontAssets(options?: LabelFontContextOptions): VerifiedLabelFontAssets;
```

读取并校验字体资产（manifest 与字体文件 SHA-256 一致、组合哈希一致）。

## Parameters

### options?

[`LabelFontContextOptions`](../interfaces/LabelFontContextOptions.md) = `{}`

目录/显式文件覆盖。

## Returns

[`VerifiedLabelFontAssets`](../interfaces/VerifiedLabelFontAssets.md)

已校验资产；`fontSha256` 参与 renderKey。

## Throws

Error 资产缺失、字节/SHA-256 不匹配、组合哈希不一致（启动失败，不回退系统字体）。
