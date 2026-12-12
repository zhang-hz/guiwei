# Function: createStaticSessionResolver()

```ts
function createStaticSessionResolver(session: SessionContext | null): SessionResolver;
```

创建静态会话解析器（仅测试/本地联调用）。

## Parameters

### session

[`SessionContext`](../interfaces/SessionContext.md) \| `null`

固定会话；null 表示始终未登录。

## Returns

[`SessionResolver`](../interfaces/SessionResolver.md)

会话解析器。
