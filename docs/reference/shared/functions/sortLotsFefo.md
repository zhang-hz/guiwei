# Function: sortLotsFefo()

```ts
function sortLotsFefo(lots: readonly InventoryLot[]): InventoryLot[];
```

按 FEFO（先到期先出）排序批次。

## Parameters

### lots

readonly [`InventoryLot`](../interfaces/InventoryLot.md)[]

批次列表（不修改入参）。

## Returns

[`InventoryLot`](../interfaces/InventoryLot.md)[]

排序后的新数组：`expires_at NULLS LAST, created_at ASC, id ASC`；无有效期批次最后消耗。
