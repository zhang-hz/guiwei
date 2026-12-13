# Type Alias: LogContext

```ts
type LogContext = Record<string, unknown> | string;
```

单条日志的上下文：结构化字段或纯消息（与 pino 的两种调用形态一致）。
