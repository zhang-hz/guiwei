# Variable: NotificationsQuery

```ts
const NotificationsQuery: ZodObject<{
  cursor: ZodOptional<ZodString>;
  kind: ZodOptional<ZodEnum<{
     borrow_due: "borrow_due";
     expired: "expired";
     expiring: "expiring";
     inbox: "inbox";
     low_stock: "low_stock";
     seasonal: "seasonal";
     system: "system";
  }>>;
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
  state: ZodOptional<ZodEnum<{
     dismissed: "dismissed";
     handled: "handled";
     read: "read";
     unread: "unread";
  }>>;
}, $strict>;
```

通知列表查询参数（游标分页 + 状态/类型筛选）。
