# Interface: MockProviderStep

脚本中的单次模型响应。

## Properties

### delayMs?

```ts
readonly delayMs?: number;
```

该次调用延迟，毫秒；用于超时/取消测试。

***

### error?

```ts
readonly error?: ProviderErrorKind;
```

制造一次 Provider 错误（用于重试/回退测试）。

***

### errorMessage?

```ts
readonly errorMessage?: string;
```

错误摘要；不得包含密钥（会被网关再次清理）。

***

### finishReason?

```ts
readonly finishReason?: LlmFinishReason;
```

结束原因；默认有工具调用时为 `tool_calls`，否则 `stop`。

***

### text?

```ts
readonly text?: string;
```

助手文本；默认为空串。

***

### toolCalls?

```ts
readonly toolCalls?: readonly MockToolCallScript[];
```

提议的工具调用；默认无。

***

### usage?

```ts
readonly usage?: Partial<LlmUsage>;
```

用量；缺省字段按 10 输入 / 5 输出 / 0 图片补齐。
