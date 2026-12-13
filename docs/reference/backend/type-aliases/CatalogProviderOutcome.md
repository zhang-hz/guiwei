# Type Alias: CatalogProviderOutcome

```ts
type CatalogProviderOutcome = 
  | {
  product: CatalogProviderProduct;
  status: "hit";
}
  | {
  status: "miss";
}
  | {
  error: CatalogProviderError;
  status: "error";
};
```

provider 单次查询结果。
