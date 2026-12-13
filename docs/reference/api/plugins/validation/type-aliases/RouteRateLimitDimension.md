# Type Alias: RouteRateLimitDimension

```ts
type RouteRateLimitDimension = "principal" | "ip+session";
```

限流维度：默认按会话成员或 IP 单键；`ip+session` 对同一请求同时消费两个键。
