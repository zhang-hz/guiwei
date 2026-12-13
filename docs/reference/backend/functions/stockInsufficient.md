# Function: stockInsufficient()

```ts
function stockInsufficient(remaining: number, requested: number): InventoryDomainError;
```

超量取用（不截断；携带 remaining/requested）。

## Parameters

### remaining

`number`

### requested

`number`

## Returns

[`InventoryDomainError`](../classes/InventoryDomainError.md)
