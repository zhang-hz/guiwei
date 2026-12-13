# Variable: CatalogProductsQuery

```ts
const CatalogProductsQuery: ZodObject<{
  cursor: ZodOptional<ZodString>;
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
  q: ZodOptional<ZodString>;
  scope: ZodOptional<ZodEnum<{
     family: "family";
     system: "system";
     third_party_cache: "third_party_cache";
  }>>;
}, $strict>;
```

商品列表查询参数（游标分页 + 作用域/关键词筛选）。
