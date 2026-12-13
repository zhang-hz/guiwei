# Variable: StockTakeRequest

```ts
const StockTakeRequest: ZodObject<{
  amount: ZodNumber;
  note: ZodOptional<ZodNullable<ZodString>>;
}, $strict>;
```

取用请求（`If-Match` + 幂等键必填；有批次时按 FEFO 自动分配）。
