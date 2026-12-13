# Interface: AiUsageSinkOptions

计量适配构造选项。

## Properties

### logger?

```ts
readonly logger?: AppLogger;
```

日志器（写入失败只告警）。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界（每条用量一个短事务）。
