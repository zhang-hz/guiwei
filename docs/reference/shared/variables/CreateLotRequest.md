# Variable: CreateLotRequest

```ts
const CreateLotRequest: ZodObject<{
  batchNo: ZodOptional<ZodNullable<ZodString>>;
  expiresAt: ZodOptional<ZodNullable<ZodString>>;
  note: ZodOptional<ZodNullable<ZodString>>;
  quantity: ZodNumber;
}, $strict>;
```

创建批次请求（幂等键必填；所有物品可填批次，ADR-140）。
