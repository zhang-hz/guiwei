# Interface: InventoryLike

库存记录的最小形状；`unit` 必须是计量链中的一层。

## Properties

### lowThreshold?

```ts
readonly lowThreshold?: number | null;
```

物品级低库存阈值覆盖；缺省按比例派生。

***

### remaining

```ts
readonly remaining: number;
```

当前剩余量（整数，唯一可扣减口径）。

***

### total

```ts
readonly total: number;
```

累计入账量（整数，历史基准，不用于扣减判断）。

***

### unit

```ts
readonly unit: string;
```

库存计量单位名称。
