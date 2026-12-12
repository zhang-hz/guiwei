# Interface: ObservabilityConfig

可观测性配置分组。

## Properties

### logLevel

```ts
readonly logLevel: "error" | "fatal" | "warn" | "info" | "debug" | "trace";
```

结构化日志级别。

***

### otelEnabled

```ts
readonly otelEnabled: boolean;
```

是否启用 OpenTelemetry 追踪（可选能力，关闭时不影响主流程）。

***

### redactPaths

```ts
readonly redactPaths: readonly string[];
```

日志/错误脱敏字段路径清单；由 logger 与错误映射共享同一来源。
