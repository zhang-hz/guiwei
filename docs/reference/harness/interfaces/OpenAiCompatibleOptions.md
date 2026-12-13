# Interface: OpenAiCompatibleOptions

适配器构造选项。

## Properties

### apiKey

```ts
readonly apiKey: Secret;
```

密钥；只在 `Authorization` 头出现一次，不进入错误/日志。

***

### baseUrl

```ts
readonly baseUrl: string;
```

Provider API 基地址（如 `https://api.deepseek.com/v1`）。

***

### capabilities?

```ts
readonly capabilities?: Partial<ProviderCapabilities>;
```

能力声明；默认视觉关闭、原生 tool-update 关闭（由部署按 Provider 真实能力配置）。

***

### chatPath?

```ts
readonly chatPath?: string;
```

聊天补全路径；默认 `/chat/completions`。

***

### extraHeaders?

```ts
readonly extraHeaders?: Readonly<Record<string, string>>;
```

额外请求头（如 `x-api-version`）；不得包含密钥。

***

### providerId

```ts
readonly providerId: string;
```

Provider 标识（如 `deepseek`、`mimo`）；写入错误与路由审计。

***

### structuredOutput?

```ts
readonly structuredOutput?: StructuredOutputMode;
```

结构化输出模式；默认 `json_object`。

***

### transport

```ts
readonly transport: HttpTransport;
```

传输函数。
