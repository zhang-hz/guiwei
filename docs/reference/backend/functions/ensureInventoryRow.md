# Function: ensureInventoryRow()

```ts
function ensureInventoryRow(
   tx: Queryable, 
   _items: InventoryItemPort, 
   familyId: string, 
   item: InventoryItemSnapshot, 
   now: Date
): Promise<InventoryRow>;
```

同事务内确保库存行存在（不存在则以物品当前数量初始化）。

## Parameters

### tx

[`Queryable`](../type-aliases/Queryable.md)

### \_items

[`InventoryItemPort`](../interfaces/InventoryItemPort.md)

### familyId

`string`

### item

[`InventoryItemSnapshot`](../interfaces/InventoryItemSnapshot.md)

### now

`Date`

## Returns

`Promise`\<[`InventoryRow`](../interfaces/InventoryRow.md)\>
