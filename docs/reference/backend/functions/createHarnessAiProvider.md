# Function: createHarnessAiProvider()

```ts
function createHarnessAiProvider(gateway: LlmGateway, options?: HarnessAiProviderOptions): AiProviderPort;
```

创建 Harness 网关适配器（含单轮 web.search 只读工具循环）。

## Parameters

### gateway

`LlmGateway`

已装配的 Harness LlmGateway（含主/备路由、重试、熔断）。

### options?

`HarnessAiProviderOptions` = `{}`

联网搜索端口（可选）。

## Returns

[`AiProviderPort`](../interfaces/AiProviderPort.md)

Provider 端口。

## Remarks

只有声明了工具且模型返回 `web.search` 调用时才执行搜索；搜索失败/未配置返回降级提示
交给模型继续（不阻塞本轮结构化输出）。未知工具不执行、不进入上下文（模型不可越权）。
