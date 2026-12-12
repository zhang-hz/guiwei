# Variable: StockRestockRequest

```ts
const StockRestockRequest: ZodObject<{
  amount: ZodNumber;
  batchNo: ZodOptional<ZodNullable<ZodString>>;
  expiresAt: ZodOptional<ZodNullable<ZodString>>;
  note: ZodOptional<ZodNullable<ZodString>>;
}, $strict>;
```

补货请求（同时增加 `total` 与 `remaining`；可指定批次）。
