# Interface: LabelRenderer

标签渲染器（实现端口 + 预览/键派生/诊断扩展）。

## Extends

- [`LabelRendererPort`](LabelRendererPort.md)

## Properties

### fontSha256

```ts
readonly fontSha256: string;
```

字体资产 SHA-256（十六进制）；参与 renderKey，字体资产变化必须同步。

#### Inherited from

[`LabelRendererPort`](LabelRendererPort.md).[`fontSha256`](LabelRendererPort.md#fontsha256)

***

### glyphChecker

```ts
readonly glyphChecker: LabelGlyphCheckerPort;
```

字形覆盖检查端口（与渲染器同一字体资产）。

***

### version

```ts
readonly version: string;
```

渲染器版本（如 `label-renderer/5`）；参与 renderKey，行为变化必须升版。

#### Inherited from

[`LabelRendererPort`](LabelRendererPort.md).[`version`](LabelRendererPort.md#version)

## Methods

### clearCaches()

```ts
clearCaches(): void;
```

清空结果缓存与 PDF 子集缓存（测试/内存回收用；不影响字体注册）。

#### Returns

`void`

***

### computePreviewKey()

```ts
computePreviewKey(input: Omit<LabelRenderInput, "variant">): string;
```

计算预览缓存键（不含 media）。

#### Parameters

##### input

`Omit`\<[`LabelRenderInput`](LabelRenderInput.md), `"variant"`\>

spec/fields（variant 不参与）。

#### Returns

`string`

64 位小写十六进制 previewKey。

***

### computeRenderKey()

```ts
computeRenderKey(input: LabelRenderInput): string;
```

计算单件 renderKey（与响应头/记录校验共用同一算法）。

#### Parameters

##### input

[`LabelRenderInput`](LabelRenderInput.md)

spec/fields/payload/variant。

#### Returns

`string`

64 位小写十六进制 renderKey。

***

### initialize()

```ts
initialize(): Promise<void>;
```

预热（字体上下文已在构造期校验/注册；本方法保留给组合根显式初始化）。

#### Returns

`Promise`\<`void`\>

完成信号（当前实现同步完成）。

***

### render()

```ts
render(input: LabelRenderInput, options?: LabelRenderTaskOptions): Promise<LabelRenderResult>;
```

渲染单件标签。

#### Parameters

##### input

[`LabelRenderInput`](LabelRenderInput.md)

spec/fields/payload/variant。

##### options?

[`LabelRenderTaskOptions`](LabelRenderTaskOptions.md)

取消信号与超时覆盖（端口只要求 1 个参数，扩展参数可选）。

#### Returns

`Promise`\<[`LabelRenderResult`](LabelRenderResult.md)\>

字节与元数据。

#### Throws

LabelRenderError 缺字（kind='glyph'）/其余渲染失败（kind='render'）；取消抛 AbortError。

#### Overrides

[`LabelRendererPort`](LabelRendererPort.md).[`render`](LabelRendererPort.md#render)

***

### renderBatchPdf()

```ts
renderBatchPdf(inputs: readonly LabelRenderInput[], options?: LabelRenderTaskOptions): Promise<LabelRenderResult>;
```

逐页排版并封装为多页 PDF。

#### Parameters

##### inputs

readonly [`LabelRenderInput`](LabelRenderInput.md)[]

按请求顺序的渲染输入（1..100）。

##### options?

[`LabelRenderTaskOptions`](LabelRenderTaskOptions.md)

取消信号与超时覆盖。

#### Returns

`Promise`\<[`LabelRenderResult`](LabelRenderResult.md)\>

多页 PDF 结果（每页尺寸取自各自 spec）。

#### Overrides

[`LabelRendererPort`](LabelRendererPort.md).[`renderBatchPdf`](LabelRendererPort.md#renderbatchpdf)

***

### renderPreview()

```ts
renderPreview(input: Omit<LabelRenderInput, "variant">, options?: LabelRenderTaskOptions): Promise<{
  heightDots: number;
  previewDataUrl: string;
  previewKey: string;
  qrBoxDots: number;
  warnings: {
     code:   | "LABEL_TEXT_TRUNCATED"
        | "LABEL_TEXT_HIDDEN"
        | "LABEL_FONT_TOO_SMALL"
        | "LABEL_FAMILY_NAME_VISIBLE";
     field?: string;
     message: string;
  }[];
  widthDots: number;
}>;
```

渲染预览（`png_2x` + data URL；与正式输出同一渲染器/布局）。

#### Parameters

##### input

`Omit`\<[`LabelRenderInput`](LabelRenderInput.md), `"variant"`\>

spec/fields/payload（variant 由实现固定为 png_2x，供浏览器平滑缩放）。

##### options?

[`LabelRenderTaskOptions`](LabelRenderTaskOptions.md)

取消信号与超时覆盖。

#### Returns

`Promise`\<\{
  `heightDots`: `number`;
  `previewDataUrl`: `string`;
  `previewKey`: `string`;
  `qrBoxDots`: `number`;
  `warnings`: \{
     `code`:   \| `"LABEL_TEXT_TRUNCATED"`
        \| `"LABEL_TEXT_HIDDEN"`
        \| `"LABEL_FONT_TOO_SMALL"`
        \| `"LABEL_FAMILY_NAME_VISIBLE"`;
     `field?`: `string`;
     `message`: `string`;
  \}[];
  `widthDots`: `number`;
\}\>

预览响应（data URL/warnings/尺寸/qrBoxDots/previewKey）。

***

### stats()

```ts
stats(): LabelRendererStats;
```

读取诊断统计。

#### Returns

[`LabelRendererStats`](LabelRendererStats.md)
