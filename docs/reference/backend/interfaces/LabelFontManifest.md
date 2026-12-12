# Interface: LabelFontManifest

字体 manifest 结构（`fonts.manifest.json`；不含时间戳，逐字节可复现）。

## Properties

### cjk

```ts
readonly cjk: LabelFontAssetEntry;
```

CJK 子集条目。

***

### dpi

```ts
readonly dpi: number;
```

固定 DPI。

***

### fontSha256

```ts
readonly fontSha256: string;
```

字体组合 SHA-256（参与 renderKey）。

***

### format

```ts
readonly format: number;
```

manifest 格式版本。

***

### generator

```ts
readonly generator: string;
```

生成器路径。

***

### license

```ts
readonly license: {
  files: {
     file: string;
     sha256: string;
  }[];
  spdx: string;
};
```

许可信息。

#### files

```ts
readonly files: {
  file: string;
  sha256: string;
}[];
```

#### spdx

```ts
readonly spdx: string;
```

***

### mono

```ts
readonly mono: LabelFontAssetEntry;
```

mono 条目。
