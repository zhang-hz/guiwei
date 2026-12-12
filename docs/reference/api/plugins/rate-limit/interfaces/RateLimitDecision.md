# Interface: RateLimitDecision

一次限流判定结果。

## Properties

### allowed

```ts
readonly allowed: boolean;
```

是否放行。

***

### remaining

```ts
readonly remaining: number;
```

剩余可用次数。

***

### resetAtMs

```ts
readonly resetAtMs: number;
```

窗口重置时间（毫秒时间戳）。

***

### retryAfterSeconds

```ts
readonly retryAfterSeconds: number;
```

建议等待秒数（超限时 ≥1）。
