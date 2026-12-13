# Function: renderBatch()

```ts
function renderBatch(inputs: readonly LabelRenderInput[], options?: LabelRenderTaskOptions): Promise<LabelRenderResult>;
```

批量渲染别名（与 `renderBatchPdf` 等价，供任务卡接口清单使用）。

## Parameters

### inputs

readonly [`LabelRenderInput`](../interfaces/LabelRenderInput.md)[]

按顺序的输入。

### options?

[`LabelRenderTaskOptions`](../interfaces/LabelRenderTaskOptions.md)

取消/超时覆盖。

## Returns

`Promise`\<[`LabelRenderResult`](../interfaces/LabelRenderResult.md)\>

多页 PDF 结果。
