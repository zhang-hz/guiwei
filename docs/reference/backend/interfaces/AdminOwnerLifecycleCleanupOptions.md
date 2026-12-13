# Interface: AdminOwnerLifecycleCleanupOptions

管理台 owner 生命周期清理器构造选项。

## Properties

### batchLimit?

```ts
readonly batchLimit?: number;
```

单批上限（默认 [ADMIN\_OWNER\_LIFECYCLE\_BATCH\_LIMIT](../variables/ADMIN_OWNER_LIFECYCLE_BATCH_LIMIT.md)）。

***

### clock?

```ts
readonly clock?: () => Date;
```

时钟注入（测试确定性）；缺省系统时钟。

#### Returns

`Date`

***

### uow

```ts
readonly uow: Pick<UnitOfWork, "runSystem">;
```

事务边界（每批一个系统短事务）。
