# Interface: SearchServiceOptions

检索服务选项。

## Properties

### favorites?

```ts
readonly favorites?: FavoriteItemReader;
```

成员收藏读取端口（favorite=1 过滤；未注入时按投影家庭级 favorite 兜底）。

***

### projections

```ts
readonly projections: ItemProjectionReader;
```

items 投影读取器（生产 API 组合根注入）。

***

### uow

```ts
readonly uow: UnitOfWork;
```
