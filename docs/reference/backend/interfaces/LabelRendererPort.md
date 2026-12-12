# Interface: LabelRendererPort

标签渲染端口：由渲染实现（S4）注入 API 组合根。

## Remarks

实现必须线程内可重入（API 并发渲染），内部缓存按 renderKey 单飞/容量受限；
不得依赖请求上下文（位置无关），不得写 DB。

## Extended by

- [`LabelRenderer`](LabelRenderer.md)

## Properties

### fontSha256

```ts
readonly fontSha256: string;
```

字体资产 SHA-256（十六进制）；参与 renderKey，字体资产变化必须同步。

***

### version

```ts
readonly version: string;
```

渲染器版本（如 `label-renderer/1`）；参与 renderKey，行为变化必须升版。

## Methods

### render()

```ts
render(input: LabelRenderInput): Promise<LabelRenderResult>;
```

渲染单件标签。

#### Parameters

##### input

[`LabelRenderInput`](LabelRenderInput.md)

spec/fields/payload/variant。

#### Returns

`Promise`\<[`LabelRenderResult`](LabelRenderResult.md)\>

字节与元数据（含 warnings）；失败抛 [LabelRenderError](../classes/LabelRenderError.md)。

***

### renderBatchPdf()

```ts
renderBatchPdf(inputs: readonly LabelRenderInput[]): Promise<LabelRenderResult>;
```

逐页渲染并封装为多页 PDF。

#### Parameters

##### inputs

readonly [`LabelRenderInput`](LabelRenderInput.md)[]

按请求顺序的渲染输入（1..100，页面=模板物理尺寸）。

#### Returns

`Promise`\<[`LabelRenderResult`](LabelRenderResult.md)\>

多页 PDF 字节；任一项失败抛 [LabelRenderError](../classes/LabelRenderError.md)。
