# Function: createHttpWebSearchPort()

```ts
function createHttpWebSearchPort(options: HttpWebSearchPortOptions): WebSearchPort;
```

创建 HTTP 搜索端口（部署配置驱动；失败统一抛 [WebSearchUnavailableError](../classes/WebSearchUnavailableError.md)）。

## Parameters

### options

[`HttpWebSearchPortOptions`](../interfaces/HttpWebSearchPortOptions.md)

端点、可选密钥、fetch 与超时。

## Returns

[`WebSearchPort`](../interfaces/WebSearchPort.md)

搜索端口。
