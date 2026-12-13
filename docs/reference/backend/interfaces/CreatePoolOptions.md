# Interface: CreatePoolOptions

连接池创建选项。

## Properties

### applicationName

```ts
readonly applicationName: string;
```

连接级应用名，用于 `pg_stat_activity` 与慢查询定位（如 `guiwei-api`）。

***

### connectionTimeoutMs?

```ts
readonly connectionTimeoutMs?: number;
```

建连超时（毫秒）。

***

### idleInTransactionTimeoutMs?

```ts
readonly idleInTransactionTimeoutMs?: number;
```

空闲事务超时（毫秒）。

***

### lockTimeoutMs?

```ts
readonly lockTimeoutMs?: number;
```

锁等待超时（毫秒）。

***

### maxConnections?

```ts
readonly maxConnections?: number;
```

连接池上限；缺省使用 `DatabaseConfig.poolSize`。

***

### onError?

```ts
readonly onError?: (error: Error) => void;
```

空闲连接错误回调；应接入结构化日志（含 requestId 体系之外的连接级错误）。

#### Parameters

##### error

`Error`

#### Returns

`void`

***

### statementTimeoutMs?

```ts
readonly statementTimeoutMs?: number;
```

语句超时（毫秒）；缺省使用 `DatabaseConfig.statementTimeoutMs`。
