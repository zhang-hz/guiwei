# Interface: JobsServiceOptions

JobsService 构造选项。

## Properties

### defaultMaxAttempts?

```ts
readonly defaultMaxAttempts?: number;
```

默认最大尝试次数；默认 3。

***

### logger?

```ts
readonly logger?: AppLogger;
```

日志器（可选；Worker 注入带 jobId 的子日志器）。

***

### now?

```ts
readonly now?: () => Date;
```

时钟注入（测试确定性）；默认系统时钟。

#### Returns

`Date`

***

### pool

```ts
readonly pool: Pool;
```

连接池（事件读取/短事务）。

***

### random?

```ts
readonly random?: () => number;
```

抖动随机源（测试确定性，返回 [0,1)）；默认 Math.random。

#### Returns

`number`

***

### terminalHooks?

```ts
readonly terminalHooks?: readonly JobTerminalHook[];
```

任务终态观察者（按域注入，如 Clay Run 收敛）。

#### Remarks

在终态结算事务内按注册顺序调用；失败回滚结算，由任务重试重放。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界。
