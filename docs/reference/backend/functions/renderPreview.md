# Function: renderPreview()

```ts
function renderPreview(input: Omit<LabelRenderInput, "variant">, options?: LabelRenderTaskOptions): Promise<{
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

预览渲染（默认渲染器；png_1x + data URL）。

## Parameters

### input

`Omit`\<[`LabelRenderInput`](../interfaces/LabelRenderInput.md), `"variant"`\>

spec/fields/payload。

### options?

[`LabelRenderTaskOptions`](../interfaces/LabelRenderTaskOptions.md)

取消/超时覆盖。

## Returns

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

预览响应。
