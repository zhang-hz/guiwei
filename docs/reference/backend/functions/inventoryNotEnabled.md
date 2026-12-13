# Function: inventoryNotEnabled()

```ts
function inventoryNotEnabled(detail?: string): InventoryDomainError;
```

库存能力不存在（非库存型物品调用库存操作）。

## Parameters

### detail?

`string` = `'物品没有库存能力'`

## Returns

[`InventoryDomainError`](../classes/InventoryDomainError.md)
