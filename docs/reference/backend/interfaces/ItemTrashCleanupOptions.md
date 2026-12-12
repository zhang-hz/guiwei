# Interface: ItemTrashCleanupOptions

构造选项。

## Properties

### batchLimit?

```ts
readonly batchLimit?: number;
```

单批上限（默认 [TRASH\_CLEANUP\_BATCH\_LIMIT](../variables/TRASH_CLEANUP_BATCH_LIMIT.md)）。

***

### clock?

```ts
readonly clock?: () => Date;
```

可注入时钟（测试覆盖到期边界；缺省 `new Date()`）。

#### Returns

`Date`

***

### photos?

```ts
readonly photos?: TrashPhotoReleasePort;
```

照片引用解除端口（有照片的到期物品必须配置，否则整批失败避免引用泄漏）。

***

### retentionDays?

```ts
readonly retentionDays?: number;
```

保留期（天，默认 30；供部署/测试覆盖）。

***

### uow

```ts
readonly uow: Pick<UnitOfWork, "runSystem">;
```

事务执行器（只用系统短事务）。
