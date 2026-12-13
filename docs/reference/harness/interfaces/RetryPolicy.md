# Interface: RetryPolicy

重试策略：每次端点调用内的重试；回退端点单独按同一策略执行一次。

## Properties

### baseDelayMs

```ts
readonly baseDelayMs: number;
```

首次退避等待，毫秒；按指数退避增长。

***

### maxAttemptsPerEndpoint

```ts
readonly maxAttemptsPerEndpoint: number;
```

单端点最大尝试次数（含首次），正整数。

***

### maxDelayMs

```ts
readonly maxDelayMs: number;
```

单次退避上限，毫秒。
