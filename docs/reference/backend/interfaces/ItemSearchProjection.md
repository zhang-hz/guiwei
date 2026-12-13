# Interface: ItemSearchProjection

物品检索投影（`SearchHit` 的数据侧超集；查询期字段由 search 模块补齐）。

## Properties

### category

```ts
category: string | null;
```

分类路径的 SearchHit 同名别名（search 模块可直接映射到 `category`）。

***

### categoryPath

```ts
categoryPath: string | null;
```

分类路径（父/当前，可能多级；无分类为 null）。

***

### deepLink

```ts
deepLink: string;
```

3D 深链：有柜体时聚焦柜内物品，否则回落到物品详情。

***

### deletedAt

```ts
deletedAt: string | null;
```

软删时间（ISO；未删除为 null）；索引器应据此移除索引项。

***

### favorite

```ts
favorite: boolean;
```

收藏标记。

#### Remarks

语义取决于读取上下文：
- 成员作用域（`ItemService.getSearchProjections(scope,...)` 或 reader 显式配置 `memberId`）：
  表示**当前成员**是否收藏该物品（`item_favorites.member_id = 成员`，ADR-145 成员级收藏）；
- 无成员上下文（`createItemProjectionReader` 未配置 `memberId`，Worker 索引快照）：
  表示**家庭内任一成员**收藏该物品（家庭级聚合，仅用于索引/诊断，不用于成员过滤）。

***

### fileId

```ts
fileId: string | null;
```

主图文件 id（无照片为 null）。

***

### itemId

```ts
itemId: string;
```

物品 id。

***

### itemVersion

```ts
itemVersion: number;
```

物品版本（索引版本核对/幂等键）。

***

### location

```ts
location: ItemLocationSnapshot;
```

结构化位置 + 中文路径。

***

### name

```ts
name: string;
```

物品名称。

***

### noteText

```ts
noteText: string;
```

备注文本（当前取物品描述；空串表示无备注）。

***

### status

```ts
status: string;
```

物品状态（stored/lent/lost/discarded/donated/wishlist）。

***

### tags

```ts
tags: string[];
```

标签名称（按名称排序）。

***

### thumbUrl

```ts
thumbUrl: string | null;
```

主图缩略图 URL（无照片为 null；服务端生成，禁止客户端拼 storage key）。
