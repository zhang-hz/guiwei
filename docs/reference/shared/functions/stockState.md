# Function: stockState()

```ts
function stockState(input: {
  inventory: InventoryLike | null;
  itemExpiresAt?: string | null;
  lots: readonly InventoryLot[];
  lowRatio?: number;
  today: string;
  warnDays?: number;
}): StockState;
```

组合派生库存状态（低库存 + 到期）。

## Parameters

### input

库存记录、批次、物品级到期日、家庭时区「今天」、临期窗口与低库存比例。

#### inventory

[`InventoryLike`](../interfaces/InventoryLike.md) \| `null`

#### itemExpiresAt?

`string` \| `null`

#### lots

readonly [`InventoryLot`](../interfaces/InventoryLot.md)[]

#### lowRatio?

`number`

#### today

`string`

#### warnDays?

`number`

## Returns

[`StockState`](../interfaces/StockState.md)

`StockState`；无库存记录时低库存为 `false`，到期状态仍按批次/物品有效期派生。

## Remarks

全端口径唯一实现：首页、列表、详情、管理台与提醒扫描只消费本函数结果。
