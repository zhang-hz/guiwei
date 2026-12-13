# Variable: StorageAdviceResponse

```ts
const StorageAdviceResponse: ZodUnion<readonly [ZodObject<{
  jobId: ZodString;
  mode: ZodLiteral<"queued">;
}, $strip>, ZodObject<{
  mode: ZodLiteral<"basic_stats">;
  notice: ZodString;
  stats: ZodRecord<ZodString, ZodNumber>;
}, $strip>]>;
```

收纳建议响应：排队任务（202/200 job）或基础统计降级。
