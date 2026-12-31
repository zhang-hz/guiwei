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
  asciiPrintable?: number;
  gb2312?: number;
  locationSeparator?: number;
  missing?: readonly string[];
  totalCodePoints?: number;
};
```

覆盖统计。

#### asciiPrintable?

```ts
readonly asciiPrintable?: number;
```

可打印 ASCII 字符数。

#### gb2312?

```ts
readonly gb2312?: number;
```

GB2312 字符数（仅 CJK 子集声明）。

#### locationSeparator?

```ts
readonly locationSeparator?: number;
```

标签位置分隔符 U+00B7 的字符数（仅 CJK 子集声明）。

#### missing?

```ts
readonly missing?: readonly string[];
```

缺失字符（构建期必须为空）。

#### totalCodePoints?

```ts
readonly totalCodePoints?: number;
```

目标字符集码位总数。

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
