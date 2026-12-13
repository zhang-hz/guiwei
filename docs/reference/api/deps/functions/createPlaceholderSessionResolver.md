# Function: createPlaceholderSessionResolver()

```ts
function createPlaceholderSessionResolver(): SessionResolver;
```

真实会话占位解析器：认证模块就绪前不接受任何会话。

## Returns

[`SessionResolver`](../interfaces/SessionResolver.md)

始终返回 null 的解析器（成员路由统一 401，健康检查公开可用）。
