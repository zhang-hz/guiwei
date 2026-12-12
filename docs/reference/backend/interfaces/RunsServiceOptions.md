# Interface: RunsServiceOptions

RunsService 构造选项。

## Properties

### pool

```ts
readonly pool: Pool;
```

连接池（独立短事务）。

***

### terminalCleanup?

```ts
readonly terminalCleanup?: RunTerminalCleanupPort;
```

终态清理端口（按域注入，如 Clay 工作区）；缺省只清 `runs.checkpoint`。

#### Remarks

进入终态的迁移与清理在同一事务执行（G-02/G-03）：中断恢复、取消、失败、
人工闸门完成都会调用；实现必须幂等。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界。
