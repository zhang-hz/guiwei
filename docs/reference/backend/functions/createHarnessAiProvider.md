# Function: createHarnessAiProvider()

```ts
function createHarnessAiProvider(gateway: LlmGateway, options?: HarnessAiProviderOptions): AiProviderPort;
```

创建 Harness 网关适配器（含可配置轮次的只读工具循环）。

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

工具循环默认 1 轮，可由请求 `maxToolRounds` 提高；总调用不超过 `maxToolRounds + 1`。
只有声明在 `tools` 中的工具才允许执行：`web.search` 由内置端口执行，其余工具只执行请求
`toolHandlers` 中登记的同名 handler。未知/未声明工具或缺少 handler 的调用不执行、不进入上下文
（模型不可越权）；handler 异常返回结构化 tool 消息，不阻塞最终结构化输出。最后一轮模型调用
只接收输出，不再执行工具。
