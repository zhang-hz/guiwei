# Interface: LlmMessage

单条会话消息。

## Remarks

`toolCalls` 只出现在 assistant 消息；`toolCallId` 只出现在 tool 消息。
工具结果内容在进入上下文前已按 retention 剪枝，canonical value 另存 artifact。
`parts` 仅用于视觉输入的用户消息；存在时 `content` 仍保留文本摘要供审计与剪枝使用。

## Properties

### content

```ts
readonly content: string;
```

文本内容；tool 消息为工具 content 摘要。

***

### parts?

```ts
readonly parts?: readonly LlmContentPart[];
```

多模态分片（仅视觉输入使用）；省略时按纯文本处理。

***

### reasoningContent?

```ts
readonly reasoningContent?: string;
```

assistant 消息的思维链原文（Provider 的 `reasoning_content`）。

#### Remarks

思考模式 + `tools` 的会话中，后续轮次必须原样回传上一轮思维链，否则 DeepSeek 返回 400；
适配器只在支持思考协议的 Provider 上发送该字段。思维链不进入日志与用量；作者 Run 的检查点只
保存会话摘要，不落思维链正文。

***

### role

```ts
readonly role: LlmRole;
```

消息角色。

***

### toolCallId?

```ts
readonly toolCallId?: string;
```

tool 消息对应的调用 ID。

***

### toolCalls?

```ts
readonly toolCalls?: readonly LlmToolCall[];
```

assistant 提议的工具调用（可为空）。
