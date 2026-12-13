# Variable: ModelRevisionListQuery

```ts
const ModelRevisionListQuery: ZodObject<{
  cursor: ZodOptional<ZodString>;
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
  reviewStatus: ZodOptional<ZodEnum<{
     approved: "approved";
     pending: "pending";
     rejected: "rejected";
  }>>;
}, $strip>;
```

revision 列表查询：审核状态与游标分页。
