# Variable: ModelTargetListQuery

```ts
const ModelTargetListQuery: ZodObject<{
  cursor: ZodOptional<ZodString>;
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
  status: ZodOptional<ZodEnum<{
     cancelled: "cancelled";
     done: "done";
     failed: "failed";
     queued: "queued";
     review_pending: "review_pending";
     running: "running";
  }>>;
}, $strip>;
```

target 列表查询：状态与游标分页。
