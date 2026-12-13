# Variable: ModelCatalogQuery

```ts
const ModelCatalogQuery: ZodObject<{
  category: ZodOptional<ZodString>;
  cursor: ZodOptional<ZodString>;
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
  q: ZodOptional<ZodString>;
  scope: ZodOptional<ZodEnum<{
     family: "family";
     system: "system";
  }>>;
  tag: ZodOptional<ZodString>;
}, $strip>;
```

目录查询：作用域、关键词、分类、标签与游标分页。
