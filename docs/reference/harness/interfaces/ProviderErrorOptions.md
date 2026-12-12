# Interface: ProviderErrorOptions

Provider 适配器错误的可选元数据。

## Properties

### details?

```ts
readonly details?: JsonValue;
```

机器可读补充信息（如 `finishReason`、`fieldPaths`）。

***

### providerRequestId?

```ts
readonly providerRequestId?: string;
```

Provider 请求 ID；用于排查，不含正文。

***

### retryable?

```ts
readonly retryable?: boolean;
```

覆盖默认重试性；仅在协议语义明确时使用。

***

### retryAfterMs?

```ts
readonly retryAfterMs?: number;
```

建议重试等待，毫秒；来自 429/503 的 `Retry-After`。

***

### statusCode?

```ts
readonly statusCode?: number;
```

HTTP 状态码；传输层异常省略。
