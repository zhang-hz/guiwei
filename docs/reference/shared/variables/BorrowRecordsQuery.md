# Variable: BorrowRecordsQuery

```ts
const BorrowRecordsQuery: ZodObject<{
  cursor: ZodOptional<ZodString>;
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
  status: ZodDefault<ZodEnum<{
     active: "active";
     all: "all";
     overdue: "overdue";
     returned: "returned";
  }>>;
}, $strict>;
```

借还记录列表查询（游标分页；`overdue` 由服务端按当前时间派生）。
