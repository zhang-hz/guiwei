# Function: createPool()

```ts
function createPool(database: DatabaseConfig, options: CreatePoolOptions): Pool;
```

创建 PostgreSQL 连接池。

## Parameters

### database

[`DatabaseConfig`](../interfaces/DatabaseConfig.md)

数据库配置（连接串、池上限、默认超时）。

### options

[`CreatePoolOptions`](../interfaces/CreatePoolOptions.md)

进程级选项（应用名、错误回调与超时覆盖）。

## Returns

`Pool`

已注册错误监听的 `pg.Pool`；调用方负责在停机时 [closePool](closePool.md)。
