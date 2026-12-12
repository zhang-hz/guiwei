# Variable: HomeSummaryResponse

```ts
const HomeSummaryResponse: ZodObject<{
  ai: ZodObject<{
     enabled: ZodBoolean;
     memberAvailable: ZodBoolean;
     quota: ZodNumber;
     usedThisMonth: ZodNumber;
  }, $strip>;
  counts: ZodObject<{
     cabinets: ZodNumber;
     expiring: ZodNumber;
     inboxContainers: ZodNumber;
     inboxItems: ZodNumber;
     items: ZodNumber;
     lowStock: ZodNumber;
     rooms: ZodNumber;
  }, $strip>;
  notifications: ZodObject<{
     unreadCount: ZodNumber;
  }, $strip>;
  recentItems: ZodArray<ZodObject<{
     addedAt: ZodISODateTime;
     id: ZodString;
     locationText: ZodString;
     name: ZodString;
     thumbUrl: ZodNullable<ZodString>;
  }, $strip>>;
  reminders: ZodArray<ZodObject<{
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
  }, $strip>>;
}, $strip>;
```

首页聚合响应。
