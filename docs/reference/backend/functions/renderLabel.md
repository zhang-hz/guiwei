# Function: renderLabel()

```ts
function renderLabel(input: LabelRenderInput, options?: LabelRenderTaskOptions): Promise<LabelRenderResult>;
```

单件渲染（默认渲染器）。

## Parameters

### input

[`LabelRenderInput`](../interfaces/LabelRenderInput.md)

spec/fields/payload/variant。

### options?

[`LabelRenderTaskOptions`](../interfaces/LabelRenderTaskOptions.md)

取消/超时覆盖。

## Returns

`Promise`\<[`LabelRenderResult`](../interfaces/LabelRenderResult.md)\>

渲染结果。
