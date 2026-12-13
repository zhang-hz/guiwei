# Function: cellLabel()

```ts
function cellLabel(cell: Pick<CabinetCell, "sectionIndex" | "rowIndex" | "slotIndex" | "kind">, scale?: {
  sectionCount: number;
  slotCount: number;
}): string;
```

格位中文标签（供位置树/柜内分组/位置路径展示；禁止输出 raw cellKey）。

## Parameters

### cell

`Pick`\<`CabinetCell`, `"sectionIndex"` \| `"rowIndex"` \| `"slotIndex"` \| `"kind"`\>

格位序号与类型。

### scale?

结构规模：分区总数与该行列数；缺省按单分区/单格处理（仍为可读文案）。

#### sectionCount

`number`

#### slotCount

`number`

## Returns

`string`

例如 `第 2 层 · 左`、`抽屉 3`、`挂衣区`；多分区时带「左区/中区/右区」前缀。
