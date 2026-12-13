# Function: createDatabaseSessionResolverAdapter()

```ts
function createDatabaseSessionResolverAdapter(
   config: Config, 
   pool: Pool, 
   uow: UnitOfWork
): SessionResolver;
```

创建数据库会话解析器适配器：把 authFamily 的 AuthenticatedSession 映射为 API 会话上下文。

## Parameters

### config

`Config`

部署配置。

### pool

`Pool`

连接池。

### uow

`UnitOfWork`

事务边界。

## Returns

[`SessionResolver`](../interfaces/SessionResolver.md)

会话解析器（生产组合根使用）。
