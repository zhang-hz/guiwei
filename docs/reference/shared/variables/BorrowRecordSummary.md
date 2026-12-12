# Variable: BorrowRecordSummary

```ts
const BorrowRecordSummary: ZodObject<{
  borrowerMemberId: ZodNullable<ZodString>;
  borrowerName: ZodNullable<ZodString>;
  dueAt: ZodNullable<ZodISODateTime>;
  id: ZodString;
  outAt: ZodISODateTime;
}, $strip>;
```

借出记录摘要。
