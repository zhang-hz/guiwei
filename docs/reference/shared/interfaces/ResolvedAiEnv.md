# Interface: ResolvedAiEnv

解析后的 AI 部署配置（密钥为原始字符串，仅限服务端内存；调用方不得打印）。

## Properties

### authorMaxOutputTokens

```ts
readonly authorMaxOutputTokens: number | null;
```

作者单次输出 token 上限；`null` 表示使用作者 Profile 默认值（384000）。

#### Remarks

思考与正文共享该预算，必须容纳 max 思考与完整源码。

***

### authorPlanReasoningEffort

```ts
readonly authorPlanReasoningEffort: "low" | "max" | "high" | null;
```

作者首次调用思考强度；`null` 表示未配置（作者 Profile 使用默认 `max`）。

#### Remarks

与 Harness `LlmReasoningEffort` 的 `low|high|max` 取值一致；只对 `model.author` 生效。
兼容键 `AI_AUTHOR_REASONING_EFFORT` 在专用键未配置时作为回退值。

***

### authorToolReasoningEffort

```ts
readonly authorToolReasoningEffort: "low" | "max" | "high" | null;
```

作者工具结果后调用思考强度；`null` 表示未配置（作者 Profile 使用默认 `max`）。

#### Remarks

与 Harness `LlmReasoningEffort` 的 `low|high|max` 取值一致；只对 `model.author` 生效。
兼容键 `AI_AUTHOR_REASONING_EFFORT` 在专用键未配置时作为回退值。

***

### baseUrl

```ts
readonly baseUrl: string | null;
```

主 Provider 基地址；未配置为 `null`。

***

### effectiveFallbackBaseUrl

```ts
readonly effectiveFallbackBaseUrl: string | null;
```

生效的回退基地址：显式配置 ?? `AI_BASE_URL`。

***

### enabled

```ts
readonly enabled: boolean;
```

部署级 AI 是否启用（默认 true）。

***

### evaluationMaxOutputTokens

```ts
readonly evaluationMaxOutputTokens: number | null;
```

评价单次输出 token 上限；`null` 表示使用评价 Profile 默认值（384000）。

#### Remarks

结构化评价 JSON 与可能共享预算的思考必须容纳在内。

***

### fallbackApiKey

```ts
readonly fallbackApiKey: string | null;
```

回退 Provider 密钥。

***

### fallbackBaseUrl

```ts
readonly fallbackBaseUrl: string | null;
```

回退 Provider 基地址（显式值，未配置为 `null`）。

***

### fallbackProvider

```ts
readonly fallbackProvider: string | null;
```

回退 Provider 标识；未配置为 `null`。

***

### modelAuthor

```ts
readonly modelAuthor: string | null;
```

作者模型名；`null` 表示复用文本模型。

***

### modelChat

```ts
readonly modelChat: string | null;
```

文本模型名。

***

### modelEmbed

```ts
readonly modelEmbed: string | null;
```

嵌入/向量模型名。

***

### modelVision

```ts
readonly modelVision: string | null;
```

视觉模型名。

***

### prices

```ts
readonly prices: {
  imageMicrosPerImage: number;
  inputMicrosPerMillionTokens: number;
  outputMicrosPerMillionTokens: number;
};
```

模型单价（micros；默认 0）。

#### imageMicrosPerImage

```ts
readonly imageMicrosPerImage: number;
```

图片单价：micros / 张。

#### inputMicrosPerMillionTokens

```ts
readonly inputMicrosPerMillionTokens: number;
```

输入 token 单价：micros / 百万 token。

#### outputMicrosPerMillionTokens

```ts
readonly outputMicrosPerMillionTokens: number;
```

输出 token 单价：micros / 百万 token。

***

### primaryApiKey

```ts
readonly primaryApiKey: string | null;
```

主 Provider 密钥（`AI_PRIMARY_API_KEY` ?? `AI_API_KEY`）。

***

### primaryProvider

```ts
readonly primaryProvider: string;
```

主 Provider 标识（默认 `deepseek`）。
