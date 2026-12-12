# Interface: InitialStockInventoryInput

初始库存入参（`CreateItemRequest.inventory` 的规范化形状）。

## Properties

### lowThreshold?

```ts
readonly lowThreshold?: number | null;
```

物品级低库存阈值覆盖（可空，缺省派生）。

***

### total

```ts
readonly total: number;
```

累计入账量（非负整数）。

***

### unit

```ts
readonly unit: string;
```

库存计量单位。
