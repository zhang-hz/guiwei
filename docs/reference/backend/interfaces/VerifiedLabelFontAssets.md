# Interface: VerifiedLabelFontAssets

已校验字体资产（路径、字节、SHA、manifest）。

## Properties

### assetDir

```ts
readonly assetDir: string;
```

资产目录绝对路径。

***

### cjkPath

```ts
readonly cjkPath: string;
```

CJK 字体绝对路径。

***

### fontSha256

```ts
readonly fontSha256: string;
```

字体组合 SHA-256（= manifest.fontSha256）。

***

### manifest

```ts
readonly manifest: LabelFontManifest;
```

manifest。

***

### monoPath

```ts
readonly monoPath: string;
```

mono 字体绝对路径。
