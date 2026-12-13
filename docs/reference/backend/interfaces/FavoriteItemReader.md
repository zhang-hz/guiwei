# Interface: FavoriteItemReader

成员收藏读取端口（供 search 的 favorite 过滤注入，BIM-4：只经 service 查询）。

## Remarks

`favorite=1` 是成员级语义（ADR-145）；search 在候选窗口内批量查询本端口后过滤，
不把成员收藏写入家庭级索引。未注入时 search 安全降级为空结果（backend-platform 负责）。

## Methods

### getFavoritedItemIds()

```ts
getFavoritedItemIds(
   familyId: string, 
   memberId: string, 
   itemIds: readonly string[]
): Promise<ReadonlySet<string>>;
```

批量查询成员已收藏的物品 id。

#### Parameters

##### familyId

`string`

家庭作用域（防止跨家庭 id 命中）。

##### memberId

`string`

成员 id（`item_favorites.member_id`）。

##### itemIds

readonly `string`[]

候选物品 id 列表。

#### Returns

`Promise`\<`ReadonlySet`\<`string`\>\>

已收藏物品 id 集合（无收藏为空集）。
