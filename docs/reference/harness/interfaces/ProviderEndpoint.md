# Interface: ProviderEndpoint

Provider 端点：一个可路由的「Provider + 模型 + 单价」组合。

## Properties

### id

```ts
readonly id: string;
```

端点 ID（如 `deepseek-chat`）；路由表引用该值。

***

### model

```ts
readonly model: string;
```

模型名。

***

### pricing

```ts
readonly pricing: ModelPricing;
```

该模型的单价；未配置时使用零单价（只计量 token）。

***

### providerId

```ts
readonly providerId: string;
```

适配器 ID；必须与已注册的 [LlmProvider.id](LlmProvider.md#id) 对应。
