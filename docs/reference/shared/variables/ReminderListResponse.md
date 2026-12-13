# Variable: ReminderListResponse

```ts
const ReminderListResponse: ZodObject<{
  items: ZodArray<ZodObject<{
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
  }, $strip>>;
}, $strip>;
```

提醒列表响应。
