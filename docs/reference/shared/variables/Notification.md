# Variable: Notification

```ts
const Notification: ZodObject<{
  body: ZodNullable<ZodString>;
  createdAt: ZodISODateTime;
  id: ZodString;
  kind: ZodEnum<{
     borrow_due: "borrow_due";
     expired: "expired";
     expiring: "expiring";
     inbox: "inbox";
     low_stock: "low_stock";
     seasonal: "seasonal";
     system: "system";
  }>;
  readAt: ZodNullable<ZodISODateTime>;
  state: ZodEnum<{
     dismissed: "dismissed";
     handled: "handled";
     read: "read";
     unread: "unread";
  }>;
  target: ZodObject<{
     eventStatus: ZodOptional<ZodNullable<ZodString>>;
     id: ZodNullable<ZodString>;
     jobType: ZodOptional<ZodNullable<ZodString>>;
     modelId: ZodOptional<ZodNullable<ZodString>>;
     objectName: ZodOptional<ZodNullable<ZodString>>;
     objectType: ZodOptional<ZodNullable<ZodString>>;
     occurrences: ZodOptional<ZodNumber>;
     runId: ZodOptional<ZodNullable<ZodString>>;
     type: ZodNullable<ZodString>;
  }, $strip>;
  title: ZodString;
}, $strip>;
```

站内通知（`borrow_due/seasonal` 为 P1 预留，首版不产生）。
