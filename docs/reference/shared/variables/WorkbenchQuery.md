# Variable: WorkbenchQuery

```ts
const WorkbenchQuery: ZodObject<{
  cursor: ZodOptional<ZodString>;
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
  scope: ZodOptional<ZodEnum<{
     family: "family";
     system: "system";
  }>>;
  status: ZodOptional<ZodEnum<{
     draft: "draft";
     published: "published";
  }>>;
}, $strip>;
```

工作台查询：作用域、草稿/已发布筛选与游标分页。
