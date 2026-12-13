# Variable: BarcodePrepareResponse

```ts
const BarcodePrepareResponse: ZodObject<{
  barcode: ZodString;
  height: ZodNullable<ZodNumber>;
  imageFileId: ZodNullable<ZodString>;
  warning: ZodNullable<ZodString>;
  width: ZodNullable<ZodNumber>;
}, $strip>;
```

商品图准备响应（无图时为 null 与可读 warning，不阻塞物品创建）。
