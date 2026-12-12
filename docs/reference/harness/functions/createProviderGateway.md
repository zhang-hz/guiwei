# Function: createProviderGateway()

```ts
function createProviderGateway(options: ProviderGatewayOptions): ProviderGateway;
```

构造 Provider 网关。

## Parameters

### options

[`ProviderGatewayOptions`](../interfaces/ProviderGatewayOptions.md)

Provider 集合、端点、路由与运行策略。

## Returns

[`ProviderGateway`](../classes/ProviderGateway.md)

网关实例；调用方应只暴露 [LlmGateway](../interfaces/LlmGateway.md) 接口给 Harness 内核。
