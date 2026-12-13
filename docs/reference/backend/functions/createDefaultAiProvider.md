# Function: createDefaultAiProvider()

```ts
function createDefaultAiProvider(
   config: AiConfig, 
   environment: AiRuntimeEnvironment, 
   options?: HarnessAiProviderOptions
): AiProviderPort | null;
```

从部署配置装配默认 Provider。

## Parameters

### config

[`AiConfig`](../interfaces/AiConfig.md)

AI 配置。

### environment

[`AiRuntimeEnvironment`](../type-aliases/AiRuntimeEnvironment.md)

运行环境；生产禁止 Mock。

### options?

`HarnessAiProviderOptions` = `{}`

## Returns

[`AiProviderPort`](../interfaces/AiProviderPort.md) \| `null`

Provider 端口；AI 关闭或配置不完整时返回 null（调用方返回明确 503，不降级）。
