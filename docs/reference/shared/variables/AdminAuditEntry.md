# Variable: AdminAuditEntry

```ts
const AdminAuditEntry: ZodObject<{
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
}, $strip>;
```

审计条目（P1 边界；只追加、不可删改）。
