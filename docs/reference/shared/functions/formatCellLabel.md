# Function: formatCellLabel()

```ts
function formatCellLabel(input: CellLabelInput): string;
```

生成格位中文标签。

## Parameters

### input

[`CellLabelInput`](../interfaces/CellLabelInput.md)

格位类型、分区/行/格序号与规模。

## Returns

`string`

例如 `第 2 层 · 左`、`抽屉 3`、`挂衣区`；多分区时带「左区 / 中区 / 右区」前缀。
