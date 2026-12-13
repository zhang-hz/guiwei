# Variable: BorrowRecordsResponse

```ts
const BorrowRecordsResponse: ZodObject<{
  hasMore: ZodBoolean;
  items: ZodArray<ZodObject<{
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
  }, $strip>>;
  nextCursor: ZodNullable<ZodString>;
  total: ZodOptional<ZodNumber>;
}, $strip>;
```

借还记录列表响应（游标分页）。
