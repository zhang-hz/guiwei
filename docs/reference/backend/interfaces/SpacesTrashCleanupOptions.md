# Interface: SpacesTrashCleanupOptions

清理器构造选项。

## Properties

### batchLimit?

```ts
readonly batchLimit?: number;
```

单批上限（默认 [SPACES\_TRASH\_CLEANUP\_BATCH\_LIMIT](../variables/SPACES_TRASH_CLEANUP_BATCH_LIMIT.md)）。

***

### clock?

```ts
readonly clock?: () => Date;
```

时钟注入（测试确定性）；缺省系统时钟。

#### Returns

`Date`

***

### files?

```ts
readonly files?: SpacesTrashFileReleasePort;
```

文件引用解除端口（有封面引用的柜子必须装配，否则该候选按阻塞跳过，不强删）。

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

事务边界（每批一个系统事务）。
