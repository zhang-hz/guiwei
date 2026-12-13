# Interface: InventoryRiskReader

库存风险读模型。

## Methods

### getFamilyRiskCounts()

```ts
getFamilyRiskCounts(familyId: string): Promise<InventoryRiskCounts>;
```

家庭风险计数。

#### Parameters

##### familyId

`string`

#### Returns

`Promise`\<[`InventoryRiskCounts`](InventoryRiskCounts.md)\>

***

### getItemState()

```ts
getItemState(familyId: string, itemId: string): Promise<InventoryItemRiskState | null>;
```

单物品风险快照；无库存记录返回 null。

#### Parameters

##### familyId

`string`

##### itemId

`string`

#### Returns

`Promise`\<[`InventoryItemRiskState`](InventoryItemRiskState.md) \| `null`\>

***

### getItemStates()

```ts
getItemStates(familyId: string, itemIds: readonly string[]): Promise<Map<string, InventoryItemRiskState>>;
```

批量物品风险快照（缺失项不在 Map 中）。

#### Parameters

##### familyId

`string`

##### itemIds

readonly `string`[]

#### Returns

`Promise`\<`Map`\<`string`, [`InventoryItemRiskState`](InventoryItemRiskState.md)\>\>

***

### listRiskItemIds()

```ts
listRiskItemIds(
   familyId: string, 
   kind: InventoryRiskKind, 
   options?: InventoryRiskListOptions
): Promise<InventoryRiskItemIds>;
```

风险物品 id 列表（low 按 remaining 升序；expiring 按到期日升序）。

#### Parameters

##### familyId

`string`

##### kind

[`InventoryRiskKind`](../type-aliases/InventoryRiskKind.md)

##### options?

[`InventoryRiskListOptions`](InventoryRiskListOptions.md)

#### Returns

`Promise`\<[`InventoryRiskItemIds`](InventoryRiskItemIds.md)\>
