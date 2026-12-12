# Variable: BorrowRecordDTO

```ts
const BorrowRecordDTO: ZodObject<{
  borrowerMemberId: ZodNullable<ZodString>;
  borrowerName: ZodString;
  dueAt: ZodNullable<ZodISODateTime>;
  id: ZodString;
  itemId: ZodString;
  itemName: ZodString;
  itemThumbUrl: ZodNullable<ZodString>;
  note: ZodNullable<ZodString>;
  outAt: ZodISODateTime;
  overdue: ZodBoolean;
  quantity: ZodNumber;
  returnedAt: ZodNullable<ZodISODateTime>;
  version: ZodNumber;
}, $strip>;
```

借还记录列表条目（含物品摘要与借出人展示名）。
