# Interface: CreateNotifyServicesOptions

组合根选项。

## Properties

### clock?

```ts
readonly clock?: () => Date;
```

时钟注入（测试确定性）。

#### Returns

`Date`

***

### inbox

```ts
readonly inbox: NotifyInboxPort;
```

待归位物品计数端口（items 模块实现）。

***

### inventory?

```ts
readonly inventory?: NotifyInventoryPort;
```

库存派生计数端口（inventory 模块实现；未就绪时省略）。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界（只读查询与首页汇总）。
