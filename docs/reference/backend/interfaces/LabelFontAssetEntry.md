# Interface: LabelFontAssetEntry

单个字体资产条目。

## Properties

### bytes

```ts
readonly bytes: number;
```

字节数。

***

### coverage

```ts
readonly coverage: {
  missing?: readonly string[];
  totalCodePoints?: number;
};
```

覆盖统计。

#### missing?

```ts
readonly missing?: readonly string[];
```

#### totalCodePoints?

```ts
readonly totalCodePoints?: number;
```

***

### family

```ts
readonly family: string;
```

canvas 注册与 PDF 使用的字体族 alias。

***

### file

```ts
readonly file: string;
```

文件名。

***

### sha256

```ts
readonly sha256: string;
```

SHA-256（小写十六进制）。
