# Interface: JobsAdminServiceOptions

任务管理服务选项。

## Properties

### clock?

```ts
readonly clock?: () => Date;
```

时钟注入（测试确定性）。

#### Returns

`Date`

***

### jobs

```ts
readonly jobs: JobsService;
```

任务服务（取消语义复用既有实现）。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界。
