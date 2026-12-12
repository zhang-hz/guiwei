# Variable: SessionListResponse

```ts
const SessionListResponse: ZodObject<{
  items: ZodArray<ZodObject<{
     authMethod: ZodOptional<ZodNullable<ZodString>>;
     createdAt: ZodISODateTime;
     current: ZodBoolean;
     deviceKind: ZodOptional<ZodEnum<{
        desktop: "desktop";
        phone: "phone";
        tablet: "tablet";
        unknown: "unknown";
     }>>;
     deviceLabel: ZodOptional<ZodNullable<ZodString>>;
     deviceName: ZodOptional<ZodString>;
     expiresAt: ZodISODateTime;
     id: ZodString;
     ipSummary: ZodNullable<ZodString>;
     lastSeenAt: ZodISODateTime;
     userAgent: ZodNullable<ZodString>;
  }, $strip>>;
}, $strip>;
```

会话列表响应（仅当前用户自己的会话）。
