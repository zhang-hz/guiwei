# Variable: ModelBatchListQuery

```ts
const ModelBatchListQuery: ZodObject<{
  cursor: ZodOptional<ZodString>;
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
  modelId: ZodOptional<ZodUUID>;
}, $strip>;
```

batch 列表查询：按模型筛选与游标分页。
