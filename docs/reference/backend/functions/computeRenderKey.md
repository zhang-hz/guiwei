# Function: computeRenderKey()

```ts
function computeRenderKey(input: LabelRenderKeyInput): string;
```

计算单件 renderKey（64 位小写十六进制）。

## Parameters

### input

`LabelRenderKeyInput`

spec/fields/payload/variant/rendererVersion/fontSha256。

## Returns

`string`

renderKey；同一输入恒等。

## Remarks

`widthDots/heightDots` 已包含在 `spec.size` 中，无需重复传参。
