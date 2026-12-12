# Variable: AccountResponse

```ts
const AccountResponse: ZodObject<{
  family: ZodNullable<ZodObject<{
     id: ZodString;
     name: ZodString;
     ownerUserId: ZodString;
     role: ZodEnum<{
        admin: "admin";
        editor: "editor";
        owner: "owner";
        viewer: "viewer";
     }>;
  }, $strip>>;
  passkeys: ZodArray<ZodObject<{
     backupEligible: ZodBoolean;
     createdAt: ZodISODateTime;
     createdVia: ZodOptional<ZodEnum<{
        device_add: "device_add";
        recovery: "recovery";
        registration: "registration";
        unknown: "unknown";
     }>>;
     deviceName: ZodString;
     id: ZodString;
     label: ZodOptional<ZodNullable<ZodString>>;
     lastUsedAt: ZodNullable<ZodISODateTime>;
     transports: ZodArray<ZodString>;
  }, $strip>>;
  passwordSet: ZodBoolean;
  recovery: ZodObject<{
     availableCount: ZodOptional<ZodNumber>;
     codesRemaining: ZodNumber;
     expiresAt: ZodOptional<ZodNullable<ZodISODateTime>>;
     format: ZodOptional<ZodEnum<{
        legacy: "legacy";
        mixed: "mixed";
        modern: "modern";
        none: "none";
     }>>;
     legacyAvailableCount: ZodOptional<ZodNumber>;
     legacyCodesRemaining: ZodNumber;
     legacyExpiresAt: ZodOptional<ZodNullable<ZodISODateTime>>;
     modernAvailableCount: ZodOptional<ZodNumber>;
  }, $strip>;
  sessions: ZodArray<ZodObject<{
     authMethod: ZodNullable<ZodString>;
     createdAt: ZodISODateTime;
     current: ZodBoolean;
     deviceKind: ZodOptional<ZodEnum<{
        desktop: "desktop";
        phone: "phone";
        tablet: "tablet";
        unknown: "unknown";
     }>>;
     deviceLabel: ZodNullable<ZodString>;
     deviceName: ZodOptional<ZodString>;
     expiresAt: ZodISODateTime;
     id: ZodString;
     lastSeenAt: ZodISODateTime;
  }, $strip>>;
  stepUp: ZodObject<{
     active: ZodBoolean;
     at: ZodNullable<ZodISODateTime>;
  }, $strip>;
  timezone: ZodOptional<ZodString>;
  user: ZodObject<{
     createdAt: ZodISODateTime;
     displayName: ZodString;
     id: ZodString;
     lastLoginAt: ZodNullable<ZodISODateTime>;
     loginId: ZodString;
     status: ZodEnum<{
        active: "active";
        deleted: "deleted";
        suspended: "suspended";
     }>;
  }, $strip>;
}, $strip>;
```

账号页安全摘要（`GET /auth/account`；仅本人会话可见）。
