# Variable: NotificationResponse

```ts
const NotificationResponse: ZodObject<{
  notification: ZodObject<{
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
}, $strip>;
```

单条通知响应（已读/忽略后返回最新状态）。
