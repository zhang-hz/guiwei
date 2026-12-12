# Interface: FamilyDeletionCleanupOptions

家庭注销执行器构造选项。

## Properties

### batchLimit?

```ts
readonly batchLimit?: number;
```

单批家庭数（默认 [FAMILY\_DELETION\_BATCH\_LIMIT](../variables/FAMILY_DELETION_BATCH_LIMIT.md)）。

***

### clock?

```ts
readonly clock?: () => Date;
```

时钟注入（测试确定性）；缺省系统时钟。

#### Returns

`Date`

***

### enabled?

```ts
readonly enabled?: boolean;
```

执行开关（默认关闭）。

#### Remarks

由组合根合并 `FAMILY_DELETION_ENABLED` 与 `FAMILY_DELETION_BACKUP_CONFIRMED` 两项环境变量：
只有同时为真才允许物理删除；关闭时 `deleteBatch` 返回 skipped，避免默认部署误删家庭数据。

***

### transactionTimeoutMs?

```ts
readonly transactionTimeoutMs?: number;
```

单批事务预算（默认 [FAMILY\_DELETION\_TRANSACTION\_TIMEOUT\_MS](../variables/FAMILY_DELETION_TRANSACTION_TIMEOUT_MS.md)）。

***

### uow

```ts
readonly uow: Pick<UnitOfWork, "runSystem">;
```

事务边界（每批一个系统事务）。
