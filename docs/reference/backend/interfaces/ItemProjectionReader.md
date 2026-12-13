# Interface: ItemProjectionReader

投影读取器（Worker `search.index.item` 组合根注入）。

## Methods

### get()

```ts
get(familyId: string, itemId: string): Promise<ItemSearchProjection | null>;
```

读取单条投影。

#### Parameters

##### familyId

`string`

家庭 id。

##### itemId

`string`

物品 id。

#### Returns

`Promise`\<[`ItemSearchProjection`](ItemSearchProjection.md) \| `null`\>

投影；不存在/跨家庭/已彻底删除时 null。

***

### getMany()

```ts
getMany(familyId: string, itemIds: readonly string[]): Promise<(ItemSearchProjection | null)[]>;
```

批量读取投影（顺序与入参一致，缺失项为 null）。

#### Parameters

##### familyId

`string`

家庭 id。

##### itemIds

readonly `string`[]

物品 id 列表。

#### Returns

`Promise`\<([`ItemSearchProjection`](ItemSearchProjection.md) \| `null`)[]\>

与 itemIds 等长的投影数组。
