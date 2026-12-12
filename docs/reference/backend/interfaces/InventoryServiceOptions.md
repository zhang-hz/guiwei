# Interface: InventoryServiceOptions

库存服务选项。

## Properties

### clock?

```ts
readonly clock?: () => Date;
```

#### Returns

`Date`

***

### expiringWarnDays?

```ts
readonly expiringWarnDays?: number;
```

临期窗口天数（默认共享 30 天）。

***

### items

```ts
readonly items: InventoryItemPort;
```

items 模块端口（行锁/数量同步/ItemDTO 描述）。

***

### lowRatio?

```ts
readonly lowRatio?: number;
```

低库存比例（默认共享 25%）。

***

### settings?

```ts
readonly settings?: InventorySettingsReader;
```

家庭库存设置端口（读取 lowRatio/expiringWarnDays；省略用共享默认）。

***

### uow

```ts
readonly uow: UnitOfWork;
```
