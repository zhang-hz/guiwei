# Function: createMockAiProvider()

```ts
function createMockAiProvider(options?: MockAiProviderOptions): AiProviderPort;
```

创建确定性 Mock Provider（仅测试/开发；生产装配路径不会使用）。

## Parameters

### options?

[`MockAiProviderOptions`](../interfaces/MockAiProviderOptions.md) = `{}`

失败/非法输出注入。

## Returns

[`AiProviderPort`](../interfaces/AiProviderPort.md)

Provider 端口。
