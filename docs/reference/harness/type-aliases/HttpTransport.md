# Type Alias: HttpTransport

```ts
type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;
```

HTTP 传输函数。

## Parameters

### request

[`HttpRequest`](../interfaces/HttpRequest.md)

## Returns

`Promise`\<[`HttpResponse`](../interfaces/HttpResponse.md)\>

## Remarks

生产注入 fetch 包装；测试注入假函数/假服务器客户端。传输层抛出的错误由适配器
统一转为 `network` 分类，且**不透传原始 message**。
