# Function: deriveItemPlacement()

```ts
function deriveItemPlacement(input: ItemPlacementInput): ItemPlacement;
```

由物品位置三元组与容器链派生放置状态。

## Parameters

### input

[`ItemPlacementInput`](../interfaces/ItemPlacementInput.md)

物品的 `cellKey`、`containerId` 与容器链。

## Returns

[`ItemPlacement`](../interfaces/ItemPlacement.md)

`placed`（有效祖先为格位或落在格位上的容器根）或 `inbox`（待归位）；
同时返回推导出的格位 key 与容器深度。

## Remarks

物品直接位于格位时 `anchor='cell'`；位于容器内时要求容器链根 `cellKey` 非空，
容器链缺失或祖先无格位一律按待归位处理（安全兜底，不臆造位置）。
