# Function: createLabelPdf()

```ts
function createLabelPdf(pages: readonly LabelPdfPage[], fonts: LabelFontContext): Promise<{
  bytes: Buffer;
  heightDots: number;
  pageCount: number;
  widthDots: number;
}>;
```

生成标签 PDF（单页或多页）。

## Parameters

### pages

readonly [`LabelPdfPage`](../interfaces/LabelPdfPage.md)[]

按输出顺序排列的页面（1..100 页；每页尺寸取自各自 plan）。

### fonts

[`LabelFontContext`](../interfaces/LabelFontContext.md)

字体上下文（含字体字节与度量）。

## Returns

`Promise`\<\{
  `bytes`: `Buffer`;
  `heightDots`: `number`;
  `pageCount`: `number`;
  `widthDots`: `number`;
\}\>

PDF 字节与页数；空输入/超 100 页抛 `LabelRenderError('render')`。

## Throws

LabelRenderError('render') 字体嵌入/PDF 保存失败、页数为 0 或超过 100。

## Remarks

输出确定性：固定元数据与 epoch 日期、`useObjectStreams:false`、字体按字符集缓存；
同一 plans+字体资产 → 同字节（自测断言）。
