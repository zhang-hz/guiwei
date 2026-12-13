# Function: parseHandLabelCode()

```ts
function parseHandLabelCode(raw: string): LabelCodeParseResult;
```

解析手输标签码：规范化后重建 canonical 形态并校验校验位。

## Parameters

### raw

`string`

用户手输文本（允许空白/连字符/下划线、小写、`O→0`、`I/L→1`）。

## Returns

[`LabelCodeParseResult`](../type-aliases/LabelCodeParseResult.md)

canonical 码串或稳定错误码；失败以判别联合返回，不抛异常。

## Remarks

`normalizeLabelCodeInput` 只做字符归一化（去分隔符、大写、易混字符替换），
结果带 `GW` 前缀的 12 位主体（家庭 4 + 类型 1 + 序列 6 + 校验 1）却不再有 canonical 分隔符；
本函数把主体重建为 `GW-XXXX-TTTTTTT-C` 后再校验校验位，供 Web 手输预检与服务端 resolve 共用。
