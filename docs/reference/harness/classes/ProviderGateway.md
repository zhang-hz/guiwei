# Class: ProviderGateway

Provider 网关。

## Remarks

构造时完成静态配置校验（端点/路由/供应商引用、Mock Provider 生产保护、
重试与熔断策略），配置错误在启动阶段失败而不是运行期半可用。

## Implements

- [`LlmGateway`](../interfaces/LlmGateway.md)

## Constructors

### Constructor

```ts
new ProviderGateway(options: ProviderGatewayOptions): ProviderGateway;
```

#### Parameters

##### options

[`ProviderGatewayOptions`](../interfaces/ProviderGatewayOptions.md)

Provider 集合、端点、路由与运行策略。

#### Returns

`ProviderGateway`

#### Throws

Error 配置不合法、引用缺失、生产环境静默启用 Mock Provider 时抛出。

## Methods

### call()

```ts
call(request: LlmCallRequest): Promise<LlmCallResult>;
```

执行一次能力调用。

#### Parameters

##### request

[`LlmCallRequest`](../interfaces/LlmCallRequest.md)

调用请求。

#### Returns

`Promise`\<[`LlmCallResult`](../type-aliases/LlmCallResult.md)\>

成功响应或结构化失败；可恢复错误不抛出。

#### Implementation of

[`LlmGateway`](../interfaces/LlmGateway.md).[`call`](../interfaces/LlmGateway.md#call)
