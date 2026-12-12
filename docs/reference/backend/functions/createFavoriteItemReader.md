# Function: createFavoriteItemReader()

```ts
function createFavoriteItemReader(options: FavoriteItemReaderOptions): FavoriteItemReader;
```

创建成员收藏读取器（API/Worker 组合根注入 search 的 `favorites` 端口，BIM-4）。

## Parameters

### options

[`FavoriteItemReaderOptions`](../interfaces/FavoriteItemReaderOptions.md)

数据库只读执行器。

## Returns

[`FavoriteItemReader`](../interfaces/FavoriteItemReader.md)

收藏读取器；签名与 backend-platform 的 `FavoriteItemReader` 端口一致：
`getFavoritedItemIds(familyId, memberId, itemIds): Promise<ReadonlySet<string>>`。
