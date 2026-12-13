# Variable: Reminder

```ts
const Reminder: ZodObject<{
  enabled: ZodBoolean;
  id: ZodString;
  lastRunAt: ZodNullable<ZodISODateTime>;
  nextRunAt: ZodNullable<ZodISODateTime>;
  type: ZodEnum<{
     borrow_due: "borrow_due";
     expired: "expired";
     expiring: "expiring";
     inbox: "inbox";
     low_stock: "low_stock";
     seasonal: "seasonal";
  }>;
  updatedAt: ZodISODateTime;
}, $strip>;
```

提醒规则（`reminders` 行）；阈值/窗口不在此重复（见家庭设置）。
