# Function: createAiGatewayFromEnv()

```ts
function createAiGatewayFromEnv(options: CreateAiGatewayOptions): LlmGateway | null;
```

按环境变量组装默认 Provider 网关。

## Parameters

### options

[`CreateAiGatewayOptions`](../interfaces/CreateAiGatewayOptions.md)

环境变量、传输层、时钟与可选端口。

## Returns

[`LlmGateway`](../interfaces/LlmGateway.md) \| `null`

网关实例；`AI_ENABLED` 关闭时返回 `null`（调用方显式降级，不伪造成功）。

## Throws

Error AI 启用但必需配置缺失时抛出；错误信息只含环境变量键名。
