# Variable: ReminderType

```ts
const ReminderType: ZodEnum<{
  borrow_due: "borrow_due";
  expired: "expired";
  expiring: "expiring";
  inbox: "inbox";
  low_stock: "low_stock";
  seasonal: "seasonal";
}>;
```

提醒类型；`reminders.type`。`borrow_due/seasonal` 为 P1 保留，首版不产生。
