# Interface: AiConfig

AI Provider 配置分组。

## Properties

### authorMaxOutputTokens

```ts
readonly authorMaxOutputTokens: number | undefined;
```

作者单次输出 token 上限覆盖；`undefined` 表示使用作者 Profile 默认 384000。

#### Remarks

思考与正文共享该预算，必须容纳 max 思考与完整源码。

***

### authorPlanReasoningEffort

```ts
readonly authorPlanReasoningEffort: LlmReasoningEffort | undefined;
```

作者首次调用（规划/理解）思考强度；`undefined` 表示使用作者 Profile 默认 `max`。

#### Remarks

只传给 `clay-author` 的模型回合端口；评价模型保持自身生成参数。

***

### authorToolReasoningEffort

```ts
readonly authorToolReasoningEffort: LlmReasoningEffort | undefined;
```

作者工具结果后调用（写源码/修正）思考强度；`undefined` 表示使用作者 Profile 默认 `max`。

#### Remarks

只传给 `clay-author` 的模型回合端口；默认不做工具轮降档；评价模型保持自身生成参数。

***

### baseUrl

```ts
readonly baseUrl: string | undefined;
```

Provider 网关地址；为空时使用适配器默认地址。

***

### enabled

```ts
readonly enabled: boolean;
```

部署级 AI 总开关（kill switch）；关闭时不调用任何 Provider。

***

### evaluationMaxOutputTokens

```ts
readonly evaluationMaxOutputTokens: number | undefined;
```

评价单次输出 token 上限覆盖；`undefined` 表示使用评价 Profile 默认 384000。

#### Remarks

只传给 `clay-evaluate/9` 评价端口；结构化 JSON 与可能共享预算的思考必须容纳在内（上限 384000）。

***

### fallbackApiKey

```ts
readonly fallbackApiKey: string | undefined;
```

回退 Provider 密钥；未配置时回退不可用，调用按显式降级返回。

***

### fallbackBaseUrl

```ts
readonly fallbackBaseUrl: string | undefined;
```

回退 Provider 基地址；缺省回落 `baseUrl`（MiMo 直连时可独立配置）。

***

### models

```ts
readonly models: {
  author: string | undefined;
  chat: string | undefined;
  embed: string | undefined;
  vision: string | undefined;
};
```

能力模型名；未配置时使用 Provider 默认值或作者 Profile 常量。

#### author

```ts
readonly author: string | undefined;
```

作者模型；未配置时 `model.author` 复用 `chat`。

#### chat

```ts
readonly chat: string | undefined;
```

#### embed

```ts
readonly embed: string | undefined;
```

#### vision

```ts
readonly vision: string | undefined;
```

***

### prices

```ts
readonly prices: {
  imageMicrosPerImage: number;
  inputMicrosPerMillionTokens: number;
  outputMicrosPerMillionTokens: number;
};
```

模型单价（micros；缺省 0，仅计量 token/图片数、不计成本）。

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
readonly primaryApiKey: string | undefined;
```

主 Provider 密钥；由 AI_PRIMARY_API_KEY 或兼容别名 AI_API_KEY 解析。

***

### providerFallback

```ts
readonly providerFallback: string;
```

直接回退 Provider 标识（addition-only；不级联）。

***

### providerPrimary

```ts
readonly providerPrimary: string;
```

主 Provider 标识（如 `deepseek`）。
