# Function: renderBatchPdf()

```ts
function renderBatchPdf(inputs: readonly LabelRenderInput[], options?: LabelRenderTaskOptions): Promise<LabelRenderResult>;
```

批量渲染为多页 PDF（默认渲染器）。

## Parameters

### inputs

readonly [`LabelRenderInput`](../interfaces/LabelRenderInput.md)[]

按顺序的输入（1..100）。

### options?

[`LabelRenderTaskOptions`](../interfaces/LabelRenderTaskOptions.md)

取消/超时覆盖。

## Returns

`Promise`\<[`LabelRenderResult`](../interfaces/LabelRenderResult.md)\>

多页 PDF 结果。
