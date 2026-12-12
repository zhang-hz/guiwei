# Interface: LlmCallFailure

网关调用失败结果。

## Properties

### attempts

```ts
readonly attempts: readonly CallAttemptSummary[];
```

全部尝试摘要。

***

### callVersion

```ts
readonly callVersion: string | null;
```

已确定的调用版本；主端点未确定时为 `null`。

***

### failure

```ts
readonly failure: RunFailure;
```

结构化失败。

***

### latencyMs

```ts
readonly latencyMs: number;
```

网关内总耗时，毫秒。

***

### ok

```ts
readonly ok: false;
```

成功标记。
