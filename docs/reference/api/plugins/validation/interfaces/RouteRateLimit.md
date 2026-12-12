# Interface: RouteRateLimit

限流配置。

## Properties

### dimensions?

```ts
readonly dimensions?: RouteRateLimitDimension;
```

限流维度；默认 `principal`（有会话按成员，否则按 IP）。

`ip+session` 用于“同一来源刷端点”和“同一账号跨来源刷端点”都需要限制的端点：
两个键任一超限即拒绝，且响应头取触发拒绝的窗口。

***

### limit

```ts
readonly limit: number;
```

窗口内允许次数。

***

### windowMs

```ts
readonly windowMs: number;
```

窗口长度（毫秒）。
