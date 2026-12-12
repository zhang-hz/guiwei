# Interface: OpsServiceOptions

运维中心服务选项。

## Properties

### clock?

```ts
readonly clock?: () => Date;
```

可注入时钟（测试确定性）；默认系统时钟。

#### Returns

`Date`

***

### host

```ts
readonly host: OpsHostPort;
```

宿主控制端口（生产为 Unix socket 代理；测试可注入内存实现）。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界（仅用于写一键操作审计）。
