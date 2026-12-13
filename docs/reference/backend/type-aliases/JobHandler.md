# Type Alias: JobHandler

```ts
type JobHandler = (context: JobHandlerContext) => Promise<JobHandlerResult | void>;
```

任务 handler；同一类型只允许注册一个。

## Parameters

### context

[`JobHandlerContext`](../interfaces/JobHandlerContext.md)

## Returns

`Promise`\<[`JobHandlerResult`](../interfaces/JobHandlerResult.md) \| `void`\>
