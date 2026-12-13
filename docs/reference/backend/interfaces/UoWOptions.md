# Interface: UoWOptions

UoW 调用选项。

## Remarks

缺省值来自创建 UoW 时的默认档位（语句 3s、事务 5s）；长事务按 [TIMEOUT\_PROFILES](../variables/TIMEOUT_PROFILES.md) 显式覆盖。

## Properties

### isolation?

```ts
readonly isolation?: TransactionIsolation;
```

隔离级别；默认 `read committed`。

***

### requestId

```ts
readonly requestId: string;
```

贯穿请求/任务/审计/日志的关联标识；必填，不允许匿名事务。

***

### retryOnDeadlock?

```ts
readonly retryOnDeadlock?: number;
```

死锁/序列化失败最大重试次数；默认 1，0 表示不重试。

***

### statementTimeoutMs?

```ts
readonly statementTimeoutMs?: number;
```

事务内语句超时（毫秒）；覆盖连接池默认值。

***

### timeoutMs?

```ts
readonly timeoutMs?: number;
```

事务总预算（毫秒）；默认取创建 UoW 时的默认值。
