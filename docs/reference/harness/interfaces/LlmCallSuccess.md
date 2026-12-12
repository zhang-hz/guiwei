# Interface: LlmCallSuccess

网关调用成功结果。

## Properties

### attempts

```ts
readonly attempts: readonly CallAttemptSummary[];
```

全部尝试摘要（按发生顺序）。

***

### callVersion

```ts
readonly callVersion: string;
```

调用版本字符串；写入 Run/用量/步骤记录。

***

### costMicros

```ts
readonly costMicros: number;
```

该次成功的估算成本，微单位。

***

### fallbackUsed

```ts
readonly fallbackUsed: boolean;
```

是否使用回退端点。

***

### latencyMs

```ts
readonly latencyMs: number;
```

网关内总耗时（含重试与退避），毫秒。

***

### model

```ts
readonly model: string;
```

实际使用的模型。

***

### ok

```ts
readonly ok: true;
```

成功标记。

***

### providerId

```ts
readonly providerId: string;
```

实际使用的 Provider。

***

### response

```ts
readonly response: LlmProviderResponse;
```

标准化响应。
