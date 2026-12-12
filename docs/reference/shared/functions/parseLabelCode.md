# Function: parseLabelCode()

```ts
function parseLabelCode(text: string): LabelCodeParseResult;
```

解析 canonical 码串并校验位。

## Parameters

### text

`string`

待解析文本；不做 trim/大小写/连字符规范化（手输规范化由调用方先做）。

## Returns

[`LabelCodeParseResult`](../type-aliases/LabelCodeParseResult.md)

解析成功结果或带稳定错误码的失败结果。
