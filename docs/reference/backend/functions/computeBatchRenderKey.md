# Function: computeBatchRenderKey()

```ts
function computeBatchRenderKey(input: LabelBatchKeyInput): string;
```

计算批量 PDF renderKey（公式与设计 §7.3 一致）。

## Parameters

### input

`LabelBatchKeyInput`

模板/尺寸/版本/有序逐码键。

## Returns

`string`

64 位小写十六进制批量键。

## Remarks

逐码键由服务端按当前 spec/fields 重算，前端无法伪造「内容已变」的批次键。
