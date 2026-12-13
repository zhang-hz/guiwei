# Variable: LotDTO

```ts
const LotDTO: ZodObject<{
  batchNo: ZodNullable<ZodString>;
  createdAt: ZodISODateTime;
  expiresAt: ZodNullable<ZodString>;
  id: ZodString;
  note: ZodNullable<ZodString>;
  quantity: ZodNumber;
  updatedAt: ZodISODateTime;
  version: ZodNumber;
}, $strip>;
```

批次 DTO（数量恒为正；归零即删除批次行）。
