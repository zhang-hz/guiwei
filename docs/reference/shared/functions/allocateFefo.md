# Function: allocateFefo()

```ts
function allocateFefo(lots: readonly InventoryLot[], amount: number): FefoAllocationResult;
```

计算一次取用的 FEFO 分配建议。

## Parameters

### lots

readonly [`InventoryLot`](../interfaces/InventoryLot.md)[]

当前批次列表（只使用 `quantity > 0` 的批次）。

### amount

`number`

请求取用的数量（非负整数）。

## Returns

[`FefoAllocationResult`](../interfaces/FefoAllocationResult.md)

每批次的扣减量与未满足数量；仅建议，最终以服务端事务结果为准。

## Remarks

过期批次默认仍参与扣减（可消耗临期品），`expiredLotPolicy=block` 由服务端拦截；
本函数不修改批次，也不产生流水。
