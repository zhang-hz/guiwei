# Variable: LotListResponse

```ts
const LotListResponse: ZodObject<{
  lots: ZodArray<ZodObject<{
     batchNo: ZodNullable<ZodString>;
     createdAt: ZodISODateTime;
     expiresAt: ZodNullable<ZodString>;
     id: ZodString;
     note: ZodNullable<ZodString>;
     quantity: ZodNumber;
     updatedAt: ZodISODateTime;
     version: ZodNumber;
  }, $strip>>;
}, $strip>;
```

批次列表响应。
