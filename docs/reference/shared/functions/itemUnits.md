# Function: itemUnits()

```ts
function itemUnits(item: CapacityItemLike): number;
```

计算一条物品记录占用的件位（展示估算）。

## Parameters

### item

[`CapacityItemLike`](../interfaces/CapacityItemLike.md)

物品的最小形状（集合件数）。

## Returns

`number`

`min(4, max(1, ceil(quantity / 3)))`。
