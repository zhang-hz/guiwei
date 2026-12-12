# Variable: CatalogLookupStatus

```ts
const CatalogLookupStatus: ZodEnum<{
  hit: "hit";
  miss: "miss";
  unavailable: "unavailable";
}>;
```

商品目录解析状态；`hit` 命中、`miss` 未收录、`unavailable` 外部目录不可用。
