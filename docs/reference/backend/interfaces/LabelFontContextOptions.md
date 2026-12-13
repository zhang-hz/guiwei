# Interface: LabelFontContextOptions

字体上下文选项。

## Extended by

- [`LabelRendererOptions`](LabelRendererOptions.md)

## Properties

### cjkFontPath?

```ts
readonly cjkFontPath?: string;
```

CJK 字体文件显式覆盖（缺省 `LABEL_FONT_PATH` 或 manifest 声明）。

***

### fontDir?

```ts
readonly fontDir?: string;
```

字体资产目录（缺省 `LABEL_FONT_DIR` 或模块同目录 assets）。

***

### monoFontPath?

```ts
readonly monoFontPath?: string;
```

mono 字体文件显式覆盖（缺省 `LABEL_FONT_MONO_PATH` 或 manifest 声明）。

***

### skipCanvasRegistration?

```ts
readonly skipCanvasRegistration?: boolean;
```

是否跳过 canvas 注册（仅 PDF 预子集/字形检查场景；默认 false）。
