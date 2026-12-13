# Interface: AiGatewayEnvConfig

AI 网关环境配置（已解析为类型化字段；密钥为不可打印包装）。

## Properties

### authorModel

```ts
readonly authorModel: string | null;
```

作者模型名；未配置时 `model.author` 复用文本模型。

***

### chatModel

```ts
readonly chatModel: string | null;
```

文本模型名。

***

### enabled

```ts
readonly enabled: boolean;
```

部署级 AI 是否启用；关闭时所有 AI 端点不可用并显式降级。

***

### fallbackApiKey

```ts
readonly fallbackApiKey: Secret | null;
```

回退 Provider 密钥；未配置为 `null`。

***

### fallbackBaseUrl

```ts
readonly fallbackBaseUrl: string | null;
```

回退 Provider API 基地址；未配置回退时为 `null`。

***

### fallbackProviderId

```ts
readonly fallbackProviderId: string | null;
```

回退 Provider 标识；为 `null` 表示不配置回退。

***

### primaryApiKey

```ts
readonly primaryApiKey: Secret | null;
```

主 Provider 密钥；未配置为 `null`。

***

### primaryBaseUrl

```ts
readonly primaryBaseUrl: string | null;
```

主 Provider API 基地址。

***

### primaryProviderId

```ts
readonly primaryProviderId: string;
```

主 Provider 标识（默认 `deepseek`）。

***

### visionModel

```ts
readonly visionModel: string | null;
```

视觉模型名；未配置时视觉能力不可用。
