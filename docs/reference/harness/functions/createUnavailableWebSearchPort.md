# Function: createUnavailableWebSearchPort()

```ts
function createUnavailableWebSearchPort(reason?: string): WebSearchPort;
```

创建不可用搜索端口（未配置/测试降级用）。

## Parameters

### reason?

`string` = `'WEB_SEARCH_UNCONFIGURED'`

原因码（默认 `WEB_SEARCH_UNCONFIGURED`）。

## Returns

[`WebSearchPort`](../interfaces/WebSearchPort.md)

每次调用都抛 [WebSearchUnavailableError](../classes/WebSearchUnavailableError.md) 的端口。
