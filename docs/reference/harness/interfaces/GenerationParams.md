# Interface: GenerationParams

生成参数；参与调用版本，不参与路由决策。

## Properties

### maxOutputTokens?

```ts
readonly maxOutputTokens?: number;
```

最大输出 token 数；省略表示 Provider 默认。

***

### reasoningEffort?

```ts
readonly reasoningEffort?: LlmReasoningEffort;
```

思考强度；仅在 Provider 声明支持思考协议时发送，省略表示 Provider 默认。

***

### temperature?

```ts
readonly temperature?: number;
```

采样温度，0–2；省略表示 Provider 默认。思考模式下 Provider 通常忽略该值。

***

### thinkingEnabled?

```ts
readonly thinkingEnabled?: boolean;
```

是否显式开启/关闭思考模式。

#### Remarks

省略表示不发送开关；`false` 时不会同时发送 `reasoningEffort`，避免开关与强度冲突。

***

### topP?

```ts
readonly topP?: number;
```

核采样阈值，0–1；省略表示 Provider 默认。
