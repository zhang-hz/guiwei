# Interface: ItemServiceOptions

物品服务选项。

## Properties

### clock?

```ts
readonly clock?: () => Date;
```

#### Returns

`Date`

***

### inventory?

```ts
readonly inventory?: ItemInventoryReadPort;
```

只读库存端口（inventory 模块实现；测试可省略）。

***

### labels?

```ts
readonly labels?: LabelsTxPort;
```

标签域创建端口（创建即发码；生产必配，测试可按需省略）。

***

### location?

```ts
readonly location?: ItemLocationReader;
```

位置读取端口（检索投影需要；生产由 spaces 模块实现）。

***

### photos?

```ts
readonly photos?: PhotoAssetPort;
```

照片资产端口（生产必配；测试可省略以隔离媒体）。

***

### placement

```ts
readonly placement: PlacementPort;
```

***

### risk?

```ts
readonly risk?: ItemRiskFilterPort;
```

库存风险筛选端口（inventory 读模型；测试可省略，此时 low/expiring 返回空页）。

***

### searchIndex?

```ts
readonly searchIndex?: SearchIndexPort;
```

***

### uow

```ts
readonly uow: UnitOfWork;
```
