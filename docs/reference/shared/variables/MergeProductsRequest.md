# Variable: MergeProductsRequest

```ts
const MergeProductsRequest: ZodObject<{
  intoId: ZodString;
}, $strict>;
```

商品合并请求（P1 边界；仅同 scope=family，迁移条码映射并写审计）。
