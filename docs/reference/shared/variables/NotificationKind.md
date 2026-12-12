# Variable: NotificationKind

```ts
const NotificationKind: ZodEnum<{
  borrow_due: "borrow_due";
  expired: "expired";
  expiring: "expiring";
  inbox: "inbox";
  low_stock: "low_stock";
  seasonal: "seasonal";
  system: "system";
}>;
```

通知类型；`notifications.kind`。P0 产生 `low_stock/expiring/expired/inbox/system`；
`borrow_due/seasonal` 为 P1 保留枚举，首版不产生（ADR-151）。
