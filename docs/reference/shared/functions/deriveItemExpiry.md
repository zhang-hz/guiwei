# Function: deriveItemExpiry()

```ts
function deriveItemExpiry(input: {
  itemExpiresAt?: string | null;
  lots: readonly InventoryLot[];
  today: string;
  warnDays?: number;
}): ExpiryDerivation;
```

派生物品级到期状态：有批次行时只看批次，否则看物品级有效期。

## Parameters

### input

批次列表、物品级到期日、家庭时区「今天」与临期窗口天数。

#### itemExpiresAt?

`string` \| `null`

#### lots

readonly [`InventoryLot`](../interfaces/InventoryLot.md)[]

#### today

`string`

#### warnDays?

`number`

## Returns

[`ExpiryDerivation`](../interfaces/ExpiryDerivation.md)

最严重的批次/物品到期状态与最近到期日；批次存在但无有效期时返回 `no_expiry`。

## Remarks

判定优先级：`expired > expiring > ok > no_expiry`；过期不自动扣减、不自动删除。
