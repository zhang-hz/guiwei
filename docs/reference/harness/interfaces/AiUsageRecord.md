# Interface: AiUsageRecord

一次 Provider 调用的计量记录；由 Host 注入的 UsageSink 落 `ai_usage`（每次尝试一行）。

## Properties

### callVersion

```ts
readonly callVersion: string;
```

调用版本字符串；见 [serializeCallVersion](../functions/serializeCallVersion.md)。

***

### capability

```ts
readonly capability: string;
```

能力 ID；与 `ai_usage.kind` 同源。

***

### estimatedCostMicros

```ts
readonly estimatedCostMicros: number;
```

估算成本，微单位；缓存命中或失败尝试为 0。

***

### failureCode?

```ts
readonly failureCode?: string;
```

失败分类码；成功尝试省略。

***

### fallbackUsed

```ts
readonly fallbackUsed: boolean;
```

是否因主 Provider 失败而使用回退；成功的回退尝试记 `true`。

***

### familyId

```ts
readonly familyId: string | null;
```

家庭作用域 ID；系统级调用为 null。

***

### latencyMs

```ts
readonly latencyMs: number;
```

端到端时延，毫秒；非负整数。

***

### model

```ts
readonly model: string;
```

模型名。

***

### provider

```ts
readonly provider: string;
```

Provider 标识。

***

### providerRequestId?

```ts
readonly providerRequestId?: string;
```

Provider 请求 ID；不含正文。

***

### runId

```ts
readonly runId: string;
```

触发 Run ID；用于归因。

***

### status

```ts
readonly status: "rate_limited" | "ok" | "error" | "disabled" | "blocked";
```

调用结果状态；与 `ai_usage.status` 同源。

***

### usage

```ts
readonly usage: LlmUsage;
```

该次尝试用量。
