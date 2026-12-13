# Function: createSseConnectionRegistry()

```ts
function createSseConnectionRegistry(maxConnections: number): SseConnectionRegistry;
```

创建 SSE 连接登记器。

## Parameters

### maxConnections

`number`

单进程上限（配置注册表 `SSE_MAX_CONN_PER_PROC`）。

## Returns

[`SseConnectionRegistry`](../interfaces/SseConnectionRegistry.md)

线程安全（单事件循环内）的登记器。
