# Function: createClayAuthorGateway()

```ts
function createClayAuthorGateway(
   config: AiConfig, 
   environment: ClayGatewayEnvironment, 
   options?: CreateClayGatewayOptions
): LlmGateway | null;
```

由部署配置装配 Clay AI 网关。

## Parameters

### config

[`AiConfig`](../../../../interfaces/AiConfig.md)

AI 配置分组（已通过启动校验）。

### environment

[`ClayGatewayEnvironment`](../type-aliases/ClayGatewayEnvironment.md)

运行环境；生产禁止 Mock。

### options?

[`CreateClayGatewayOptions`](../interfaces/CreateClayGatewayOptions.md) = `{}`

用量计量等可选端口。

## Returns

`LlmGateway` \| `null`

网关；AI 关闭或配置不完整时返回 `null`。
