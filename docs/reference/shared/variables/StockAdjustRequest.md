# Variable: StockAdjustRequest

```ts
const StockAdjustRequest: ZodObject<{
  lotCounts: ZodOptional<ZodArray<ZodObject<{
     lotId: ZodString;
     quantity: ZodNumber;
  }, $strip>>>;
  note: ZodString;
  remaining: ZodNumber;
}, $strict>;
```

盘点请求（差额写 adjust 流水；批次不能转负）。
