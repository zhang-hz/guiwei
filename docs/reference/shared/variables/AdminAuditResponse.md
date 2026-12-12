# Variable: AdminAuditResponse

```ts
const AdminAuditResponse: ZodObject<{
  hasMore: ZodBoolean;
  items: ZodArray<ZodObject<{
     action: ZodString;
     actorName: ZodNullable<ZodString>;
     createdAt: ZodISODateTime;
     entityId: ZodNullable<ZodString>;
     entityType: ZodNullable<ZodString>;
     failureCode: ZodNullable<ZodString>;
     id: ZodString;
     requestId: ZodNullable<ZodString>;
     result: ZodEnum<{
        failure: "failure";
        success: "success";
     }>;
     summary: ZodRecord<ZodString, ZodUnknown>;
  }, $strip>>;
  nextCursor: ZodNullable<ZodString>;
  total: ZodOptional<ZodNumber>;
}, $strip>;
```

管理台审计响应（游标分页）。
