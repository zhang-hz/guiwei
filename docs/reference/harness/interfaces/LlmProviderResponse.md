# Interface: LlmProviderResponse

Provider 成功返回的标准化响应。

## Properties

### finishReason

```ts
readonly finishReason: LlmFinishReason;
```

结束原因；`length`/`content_filter` 视为不完整或拒绝，不假装成功。

***

### headersMs?

```ts
readonly headersMs?: number;
```

从发起请求到收到响应头的耗时（毫秒）。

***

### model

```ts
readonly model: string;
```

Provider 实际使用的模型名（回退时与请求不同）。

***

### providerRequestId?

```ts
readonly providerRequestId?: string;
```

Provider 请求 ID；用于排查，不含密钥与正文。

***

### reasoningContent?

```ts
readonly reasoningContent?: string;
```

思维链原文（Provider 的 `reasoning_content`）；仅思考模式响应存在。

#### Remarks

调用方必须把它写回 assistant 消息，供带 `tools` 的后续轮次原样回传；
不得写入日志或用量；作者 Run 的检查点只保存会话摘要，不落思维链正文。

***

### requestId?

```ts
readonly requestId?: string;
```

Provider 响应 JSON 的 `id`；用于排查，不含密钥与正文。

***

### text

```ts
readonly text: string;
```

助手文本；工具调用回合可能为空串。

***

### toolCalls

```ts
readonly toolCalls: readonly LlmToolCall[];
```

提议的工具调用；串行执行由 Harness 保证。

***

### usage

```ts
readonly usage: LlmUsage;
```

该次调用用量。
