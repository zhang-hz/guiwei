# Interface: LlmGateway

Provider 网关接口；RunEngine 只依赖该端口。

## Methods

### call()

```ts
call(request: LlmCallRequest): Promise<LlmCallResult>;
```

执行一次能力调用（含主/备路由、重试、超时、熔断与计量）。

#### Parameters

##### request

[`LlmCallRequest`](LlmCallRequest.md)

调用请求。

#### Returns

`Promise`\<[`LlmCallResult`](../type-aliases/LlmCallResult.md)\>

成功响应或结构化失败；不抛出可恢复错误。
