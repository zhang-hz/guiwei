# Interface: RateLimitDecision

限流判定结果。

## Properties

### allowed

```ts
readonly allowed: boolean;
```

是否允许该次调用。

***

### retryAfterMs?

```ts
readonly retryAfterMs?: number;
```

被拒绝时建议的重试等待，毫秒；省略表示不提供建议。
