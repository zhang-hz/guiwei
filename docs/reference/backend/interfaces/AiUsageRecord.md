# Interface: AiUsageRecord

`ai_usage` 记录（每次调用一行，含失败/缓存命中）。

## Properties

### cacheHit

```ts
readonly cacheHit: boolean;
```

***

### callVersion

```ts
readonly callVersion: string;
```

***

### estimatedCostMicros

```ts
readonly estimatedCostMicros: number | null;
```

***

### familyId

```ts
readonly familyId: string | null;
```

家庭 id；系统库生成（scope='system'）为 null。

***

### imageCount

```ts
readonly imageCount: number;
```

***

### inputTokens

```ts
readonly inputTokens: number | null;
```

***

### kind

```ts
readonly kind: 
  | "model.review"
  | "add_item"
  | "complete_item"
  | "storage_advice"
  | "find.parse"
  | "find.answer"
  | "web.search"
  | "model.author"
  | "system.memory";
```

***

### latencyMs

```ts
readonly latencyMs: number | null;
```

***

### model

```ts
readonly model: string;
```

***

### outputTokens

```ts
readonly outputTokens: number | null;
```

***

### provider

```ts
readonly provider: string;
```

***

### runId

```ts
readonly runId: string | null;
```

***

### scope?

```ts
readonly scope?: "family" | "system";
```

作用域归因；缺省按 `familyId` 推导（null→system，否则 family）。

***

### status

```ts
readonly status: "error" | "disabled" | "ok" | "rate_limited" | "blocked";
```

***

### userId

```ts
readonly userId: string | null;
```
