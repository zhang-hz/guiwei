# Function: createSessionAuthResolver()

```ts
function createSessionAuthResolver(options: SessionAuthResolverOptions): SessionAuthResolver;
```

创建数据库会话解析器。

## Parameters

### options

[`SessionAuthResolverOptions`](../interfaces/SessionAuthResolverOptions.md)

连接池、UoW、配置与可注入时钟。

## Returns

[`SessionAuthResolver`](../interfaces/SessionAuthResolver.md)

会话解析器（API 组合根注入）。
