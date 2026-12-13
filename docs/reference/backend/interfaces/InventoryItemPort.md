# Interface: InventoryItemPort

物品端口（items 模块实现）：库存模块不直读写 items 表。

## Methods

### describe()

```ts
describe(scope: InventoryScope, itemId: string): Promise<Record<string, unknown>>;
```

读取完整 ItemDTO（StockMutationResponse.item，事务内或事务后均可）。

#### Parameters

##### scope

[`InventoryScope`](InventoryScope.md)

##### itemId

`string`

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### inventorySettings()?

```ts
inventorySettings?(familyId: string): Promise<{
  expiringWarnDays: number;
  lowRatio: number;
}>;
```

家庭低库存比例与临期窗口（来自家庭设置；缺省用共享默认值）。

#### Parameters

##### familyId

`string`

#### Returns

`Promise`\<\{
  `expiringWarnDays`: `number`;
  `lowRatio`: `number`;
\}\>

***

### lock()

```ts
lock(
   tx: Queryable, 
   familyId: string, 
   itemId: string
): Promise<InventoryItemSnapshot | null>;
```

家庭作用域内按 id 锁定物品行（FOR UPDATE），不存在/软删返回 null。

#### Parameters

##### tx

[`Queryable`](../type-aliases/Queryable.md)

##### familyId

`string`

##### itemId

`string`

#### Returns

`Promise`\<[`InventoryItemSnapshot`](InventoryItemSnapshot.md) \| `null`\>

***

### syncQuantity()

```ts
syncQuantity(
   tx: Queryable, 
   familyId: string, 
   itemId: string, 
   quantity: number, 
   now: Date
): Promise<InventoryItemSnapshot>;
```

同步 items.quantity=remaining 并递增版本；返回更新后快照。

#### Parameters

##### tx

[`Queryable`](../type-aliases/Queryable.md)

##### familyId

`string`

##### itemId

`string`

##### quantity

`number`

##### now

`Date`

#### Returns

`Promise`\<[`InventoryItemSnapshot`](InventoryItemSnapshot.md)\>
