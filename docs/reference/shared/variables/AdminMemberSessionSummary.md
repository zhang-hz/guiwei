# Variable: AdminMemberSessionSummary

```ts
const AdminMemberSessionSummary: ZodObject<{
  authMethod: ZodNullable<ZodString>;
  createdAt: ZodISODateTime;
  deviceKind: ZodEnum<{
     desktop: "desktop";
     phone: "phone";
     tablet: "tablet";
     unknown: "unknown";
  }>;
  deviceName: ZodString;
  expiresAt: ZodISODateTime;
  id: ZodString;
  lastSeenAt: ZodISODateTime;
}, $strip>;
```

成员会话摘要（owner 可见；不含会话 token/哈希）。
