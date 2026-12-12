# Interface: DatabaseConfig

数据库配置分组。

## Properties

### idleInTransactionTimeoutMs

```ts
readonly idleInTransactionTimeoutMs: number;
```

事务开启后连接空闲超时（毫秒；缺省 30s），由服务端回滚释放。

***

### lockTimeoutMs

```ts
readonly lockTimeoutMs: number;
```

连接级锁等待超时（毫秒；缺省 2s），避免无限等待行锁。

***

### poolSize

```ts
readonly poolSize: number;
```

API 连接池上限；Worker 由部署固定为更小值（见 backend.md §6.3）。

***

### statementTimeoutMs

```ts
readonly statementTimeoutMs: number;
```

连接级语句超时（毫秒；缺省 15s）；结构 apply 等长事务在调用处显式覆盖。

***

### transactionTimeoutMs

```ts
readonly transactionTimeoutMs: number;
```

应用层事务总预算（毫秒；缺省 20s，需覆盖语句超时）。

***

### url

```ts
readonly url: string;
```

PostgreSQL 连接串；只允许来自环境变量，禁止写入日志。
