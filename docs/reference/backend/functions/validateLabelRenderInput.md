# Function: validateLabelRenderInput()

```ts
function validateLabelRenderInput(input: LabelRenderPrecheckInput, options?: LabelRenderPrecheckOptions): LabelFieldIssue[];
```

聚合渲染前阻断项。

## Parameters

### input

[`LabelRenderPrecheckInput`](../interfaces/LabelRenderPrecheckInput.md)

spec/fields/payload。

### options?

[`LabelRenderPrecheckOptions`](../interfaces/LabelRenderPrecheckOptions.md) = `{}`

字形检查端口（生产必传）与文本测量。

## Returns

[`LabelFieldIssue`](../interfaces/LabelFieldIssue.md)[]

阻断项列表（空数组=可渲染）；字体缺字以 `LABEL_FONT_MISSING_GLYPH` 返回（字符去重）。

## Remarks

载荷长度/QR 容量在渲染阶段由 `qr.ts` 断言（`LABEL_RENDER_FAILED`）；
本函数只做可静态判定的字段/模板校验，避免为校验生成二维码矩阵。
