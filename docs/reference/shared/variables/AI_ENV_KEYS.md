# Variable: AI\_ENV\_KEYS

```ts
const AI_ENV_KEYS: {
  apiKey: "AI_API_KEY";
  authorMaxOutputTokens: "AI_AUTHOR_MAX_OUTPUT_TOKENS";
  authorPlanReasoningEffort: "AI_AUTHOR_PLAN_REASONING_EFFORT";
  authorReasoningEffort: "AI_AUTHOR_REASONING_EFFORT";
  authorToolReasoningEffort: "AI_AUTHOR_TOOL_REASONING_EFFORT";
  baseUrl: "AI_BASE_URL";
  enabled: "AI_ENABLED";
  evaluationMaxOutputTokens: "AI_EVALUATION_MAX_OUTPUT_TOKENS";
  fallbackApiKey: "AI_FALLBACK_API_KEY";
  fallbackBaseUrl: "AI_FALLBACK_BASE_URL";
  modelAuthor: "AI_MODEL_AUTHOR";
  modelChat: "AI_MODEL_CHAT";
  modelEmbed: "AI_MODEL_EMBED";
  modelVision: "AI_MODEL_VISION";
  priceImage: "AI_MODEL_PRICE_IMAGE_MICROS";
  priceInput: "AI_MODEL_PRICE_INPUT_MICROS_PER_MILLION_TOKENS";
  priceOutput: "AI_MODEL_PRICE_OUTPUT_MICROS_PER_MILLION_TOKENS";
  primaryApiKey: "AI_PRIMARY_API_KEY";
  providerFallback: "AI_PROVIDER_FALLBACK";
  providerPrimary: "AI_PROVIDER_PRIMARY";
};
```

AI 部署配置键名（与 backend.md §9 配置注册表同行；改名必须先改文档）。

## Type Declaration

### apiKey

```ts
readonly apiKey: "AI_API_KEY" = 'AI_API_KEY';
```

兼容别名：等同于 `AI_PRIMARY_API_KEY`。

### authorMaxOutputTokens

```ts
readonly authorMaxOutputTokens: "AI_AUTHOR_MAX_OUTPUT_TOKENS" = 'AI_AUTHOR_MAX_OUTPUT_TOKENS';
```

作者单次输出 token 上限覆盖。

#### Remarks

思考与正文共享该上限（Provider 的 `max_tokens` 同时覆盖 reasoning 与正文）；
未配置时使用作者 Profile 默认 384000。上限 384000 对应 Provider 当前最大输出预算。

### authorPlanReasoningEffort

```ts
readonly authorPlanReasoningEffort: "AI_AUTHOR_PLAN_REASONING_EFFORT" = 'AI_AUTHOR_PLAN_REASONING_EFFORT';
```

作者首次调用（规划/理解，尚无工具结果）的思考强度覆盖（`low|high|max`）。

#### Remarks

只影响 `model.author` 的 `phase=plan` 调用；未配置时使用作者 Profile 的 `max`。
作者全流程固定 `max`，该键只作为显式覆盖入口；评价模型不读取该键；
Provider 不支持思考协议时适配器不会发送该参数。

### authorReasoningEffort

```ts
readonly authorReasoningEffort: "AI_AUTHOR_REASONING_EFFORT" = 'AI_AUTHOR_REASONING_EFFORT';
```

作者思考强度的兼容覆盖键（`low|high|max`）。

#### Remarks

保留用于既有部署：未设置 plan/tool 专用键时同时作用于两个阶段；
专用键优先。新部署应使用 `AI_AUTHOR_PLAN_REASONING_EFFORT`/`AI_AUTHOR_TOOL_REASONING_EFFORT`。

### authorToolReasoningEffort

```ts
readonly authorToolReasoningEffort: "AI_AUTHOR_TOOL_REASONING_EFFORT" = 'AI_AUTHOR_TOOL_REASONING_EFFORT';
```

作者收到工具结果后调用（写源码/修正）的思考强度覆盖（`low|high|max`）。

#### Remarks

只影响 `model.author` 的 `phase=tool` 调用；未配置时使用作者 Profile 的 `max`。
默认不做工具轮降档；思考与正文共享输出预算，预算按 max 思考预留。

### baseUrl

```ts
readonly baseUrl: "AI_BASE_URL" = 'AI_BASE_URL';
```

主 Provider API 基地址。

### enabled

```ts
readonly enabled: "AI_ENABLED" = 'AI_ENABLED';
```

部署级 AI 开关；显式布尔（`0/1/true/false/on/off/yes/no`），默认开启。

### evaluationMaxOutputTokens

```ts
readonly evaluationMaxOutputTokens: "AI_EVALUATION_MAX_OUTPUT_TOKENS" = 'AI_EVALUATION_MAX_OUTPUT_TOKENS';
```

评价单次输出 token 上限覆盖。

#### Remarks

评价输出是结构化 JSON；思考若被 Provider 开启会与正文共享该上限。
未配置时使用评价 Profile 默认 384000。上限 384000 允许部署按实际输出覆盖。

### fallbackApiKey

```ts
readonly fallbackApiKey: "AI_FALLBACK_API_KEY" = 'AI_FALLBACK_API_KEY';
```

回退 Provider 密钥。

### fallbackBaseUrl

```ts
readonly fallbackBaseUrl: "AI_FALLBACK_BASE_URL" = 'AI_FALLBACK_BASE_URL';
```

回退 Provider API 基地址（可选；缺省回落 `AI_BASE_URL`）。

### modelAuthor

```ts
readonly modelAuthor: "AI_MODEL_AUTHOR" = 'AI_MODEL_AUTHOR';
```

作者模型名（按 Provider；可选）。

#### Remarks

只影响 `model.author`；未配置时作者复用 `AI_MODEL_CHAT` 的模型。
作者模型独立路由时不自动回退到其它模型，避免静默换模型。

### modelChat

```ts
readonly modelChat: "AI_MODEL_CHAT" = 'AI_MODEL_CHAT';
```

文本模型名（按 Provider）。

### modelEmbed

```ts
readonly modelEmbed: "AI_MODEL_EMBED" = 'AI_MODEL_EMBED';
```

嵌入/向量模型名（按 Provider；未配置时语义检索不可用）。

### modelVision

```ts
readonly modelVision: "AI_MODEL_VISION" = 'AI_MODEL_VISION';
```

视觉模型名（按 Provider；未配置时视觉能力不可用）。

### priceImage

```ts
readonly priceImage: "AI_MODEL_PRICE_IMAGE_MICROS" = 'AI_MODEL_PRICE_IMAGE_MICROS';
```

图片单价（micros / 张）。

### priceInput

```ts
readonly priceInput: "AI_MODEL_PRICE_INPUT_MICROS_PER_MILLION_TOKENS" = 'AI_MODEL_PRICE_INPUT_MICROS_PER_MILLION_TOKENS';
```

输入 token 单价（micros / 百万 token）。

### priceOutput

```ts
readonly priceOutput: "AI_MODEL_PRICE_OUTPUT_MICROS_PER_MILLION_TOKENS" = 'AI_MODEL_PRICE_OUTPUT_MICROS_PER_MILLION_TOKENS';
```

输出 token 单价（micros / 百万 token）。

### primaryApiKey

```ts
readonly primaryApiKey: "AI_PRIMARY_API_KEY" = 'AI_PRIMARY_API_KEY';
```

主 Provider 密钥（优先于兼容别名 `AI_API_KEY`）。

### providerFallback

```ts
readonly providerFallback: "AI_PROVIDER_FALLBACK" = 'AI_PROVIDER_FALLBACK';
```

直接回退 Provider 标识（可空；`mimo` 为 addition-only 回退）。

### providerPrimary

```ts
readonly providerPrimary: "AI_PROVIDER_PRIMARY" = 'AI_PROVIDER_PRIMARY';
```

主 Provider 标识（默认 `deepseek`）。
