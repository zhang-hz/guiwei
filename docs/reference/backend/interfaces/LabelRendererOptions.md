# Interface: LabelRendererOptions

渲染器配置。

## Extends

- [`LabelFontContextOptions`](LabelFontContextOptions.md)

## Properties

### batchTimeoutMs?

```ts
readonly batchTimeoutMs?: number;
```

批量默认超时（ms）。

***

### cache?

```ts
readonly cache?: 
  | false
  | {
  maxBytes?: number;
  maxEntries?: number;
};
```

缓存配置；`false` 关闭缓存（自测对照用）。

***

### cjkFontPath?

```ts
readonly cjkFontPath?: string;
```

CJK 字体文件显式覆盖（缺省 `LABEL_FONT_PATH` 或 manifest 声明）。

#### Inherited from

[`LabelFontContextOptions`](LabelFontContextOptions.md).[`cjkFontPath`](LabelFontContextOptions.md#cjkfontpath)

***

### fontDir?

```ts
readonly fontDir?: string;
```

字体资产目录（缺省 `LABEL_FONT_DIR` 或模块同目录 assets）。

#### Inherited from

[`LabelFontContextOptions`](LabelFontContextOptions.md).[`fontDir`](LabelFontContextOptions.md#fontdir)

***

### maxConcurrency?

```ts
readonly maxConcurrency?: number;
```

并发上限（默认 2）。

***

### monoFontPath?

```ts
readonly monoFontPath?: string;
```

mono 字体文件显式覆盖（缺省 `LABEL_FONT_MONO_PATH` 或 manifest 声明）。

#### Inherited from

[`LabelFontContextOptions`](LabelFontContextOptions.md).[`monoFontPath`](LabelFontContextOptions.md#monofontpath)

***

### queueLimit?

```ts
readonly queueLimit?: number;
```

排队上限（默认 64）。

***

### skipCanvasRegistration?

```ts
readonly skipCanvasRegistration?: boolean;
```

是否跳过 canvas 注册（仅 PDF 预子集/字形检查场景；默认 false）。

#### Inherited from

[`LabelFontContextOptions`](LabelFontContextOptions.md).[`skipCanvasRegistration`](LabelFontContextOptions.md#skipcanvasregistration)

***

### timeoutMs?

```ts
readonly timeoutMs?: number;
```

单件默认超时（ms）。
