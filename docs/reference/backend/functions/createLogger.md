# Function: createLogger()

```ts
function createLogger(options: CreateLoggerOptions): AppLogger;
```

创建结构化日志器。

## Parameters

### options

[`CreateLoggerOptions`](../interfaces/CreateLoggerOptions.md)

级别、脱敏清单与服务名。

## Returns

[`AppLogger`](../interfaces/AppLogger.md)

满足 [AppLogger](../interfaces/AppLogger.md) 的 pino 实例（结构化字段与父级合并）。
