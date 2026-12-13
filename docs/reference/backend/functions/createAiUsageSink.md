# Function: createAiUsageSink()

```ts
function createAiUsageSink(options: AiUsageSinkOptions): UsageSink;
```

创建 Harness UsageSink → `ai_usage` 计量适配。

## Parameters

### options

[`AiUsageSinkOptions`](../interfaces/AiUsageSinkOptions.md)

事务边界与日志器。

## Returns

`UsageSink`

`UsageSink`；家庭与系统调用都计量，写入失败不抛错（只告警）。
