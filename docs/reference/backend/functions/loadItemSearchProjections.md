# Function: loadItemSearchProjections()

```ts
function loadItemSearchProjections(
   db: Queryable, 
   familyId: string, 
   itemIds: readonly string[], 
   location: ItemLocationReader, 
   photoUrl?: (fileId: string) => string, 
   favoriteMemberId?: string | null
): Promise<(ItemSearchProjection | null)[]>;
```

批量加载并组装检索投影。

## Parameters

### db

`Queryable`

数据库执行器（Pool/事务）。

### familyId

`string`

家庭作用域。

### itemIds

readonly `string`[]

物品 id 列表。

### location

[`ItemLocationReader`](../interfaces/ItemLocationReader.md)

位置读取端口。

### photoUrl?

(`fileId`: `string`) => `string`

照片 URL 生成（默认 content 路由）。

### favoriteMemberId?

`string` \| `null` = `null`

## Returns

`Promise`\<([`ItemSearchProjection`](../interfaces/ItemSearchProjection.md) \| `null`)[]\>

与 itemIds 等长、缺失项为 null 的投影数组。
