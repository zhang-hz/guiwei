# Interface: HomeServiceOptions

首页聚合服务选项。

## Properties

### config

```ts
readonly config: Config;
```

部署配置（AI 开关）。

***

### containers

```ts
readonly containers: ContainerService;
```

容器服务（待归位容器数）。

***

### inventory?

```ts
readonly inventory?: HomeInventoryPort;
```

库存风险端口（inventory 模块/组合根实现；省略时 lowStock/expiring 为 0 占位）。

***

### items

```ts
readonly items: ItemService;
```

物品服务（计数/最近物品/检索投影）。

***

### notifySummary?

```ts
readonly notifySummary?: HomeNotifySummaryPort;
```

通知汇总端口（notify 模块实现；省略时保持空占位）。

***

### spaces

```ts
readonly spaces: SpaceService;
```

空间服务（房间/柜体）。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界（并行只读聚合）。
