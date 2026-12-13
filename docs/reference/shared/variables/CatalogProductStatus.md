# Variable: CatalogProductStatus

```ts
const CatalogProductStatus: ZodEnum<{
  active: "active";
  deprecated: "deprecated";
  merged: "merged";
}>;
```

商品目录条目状态；`catalog_products.status`。合并后旧条目 `merged` 并指向新条目。
