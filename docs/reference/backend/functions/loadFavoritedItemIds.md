# Function: loadFavoritedItemIds()

```ts
function loadFavoritedItemIds(
   db: Queryable, 
   familyId: string, 
   memberId: string, 
   itemIds: readonly string[]
): Promise<ReadonlySet<string>>;
```

批量查询成员收藏物品 id（search favorite 过滤端口实现）。

## Parameters

### db

`Queryable`

数据库执行器。

### familyId

`string`

家庭作用域（join items 防跨家庭命中）。

### memberId

`string`

成员 id。

### itemIds

readonly `string`[]

候选物品 id 列表（空数组返回空集）。

## Returns

`Promise`\<`ReadonlySet`\<`string`\>\>

已收藏物品 id 集合。
