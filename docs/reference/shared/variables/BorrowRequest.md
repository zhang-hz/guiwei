# Variable: BorrowRequest

```ts
const BorrowRequest: ZodObject<{
  borrowerMemberId: ZodOptional<ZodNullable<ZodString>>;
  borrowerName: ZodOptional<ZodNullable<ZodString>>;
  dueAt: ZodOptional<ZodNullable<ZodISODateTime>>;
  note: ZodOptional<ZodNullable<ZodString>>;
  quantity: ZodOptional<ZodNumber>;
}, $strict>;
```

借出请求（P1 边界保留：端点/service 保留，首版 Web 不渲染入口）。
