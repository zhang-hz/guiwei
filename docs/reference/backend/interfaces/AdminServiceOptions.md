# Interface: AdminServiceOptions

管理台服务选项。

## Properties

### clock?

```ts
readonly clock?: () => Date;
```

时钟注入（测试确定性）；默认系统时钟。

#### Returns

`Date`

***

### inventory?

```ts
readonly inventory?: AdminInventorySummaryPort;
```

库存风险摘要端口（inventory 只读；省略时 lowStock/expiring 保持 0 占位）。

***

### quota

```ts
readonly quota: QuotaService;
```

媒体配额服务（家庭媒体用量/配额）。

***

### store

```ts
readonly store: MediaStore;
```

媒体存储端口（磁盘水位）。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界（只读查询与配额快照）。
