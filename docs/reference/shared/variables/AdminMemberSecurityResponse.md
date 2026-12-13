# Variable: AdminMemberSecurityResponse

```ts
const AdminMemberSecurityResponse: ZodObject<{
  passkeys: ZodArray<ZodObject<{
     createdAt: ZodISODateTime;
     deviceName: ZodString;
     id: ZodString;
     lastUsedAt: ZodNullable<ZodISODateTime>;
     transports: ZodArray<ZodString>;
  }, $strip>>;
  passwordSet: ZodBoolean;
  recovery: ZodObject<{
     availableCount: ZodNumber;
     expiresAt: ZodNullable<ZodISODateTime>;
     format: ZodEnum<{
        legacy: "legacy";
        mixed: "mixed";
        modern: "modern";
        none: "none";
     }>;
  }, $strip>;
  sessions: ZodArray<ZodObject<{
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
  }, $strip>>;
  statusMeta: ZodObject<{
     changedAt: ZodNullable<ZodISODateTime>;
     changedByName: ZodNullable<ZodString>;
     reason: ZodNullable<ZodString>;
  }, $strip>;
  user: ZodObject<{
     createdAt: ZodISODateTime;
     displayName: ZodString;
     id: ZodString;
     isSelf: ZodBoolean;
     joinedAt: ZodISODateTime;
     lastLoginAt: ZodNullable<ZodISODateTime>;
     loginId: ZodString;
     memberId: ZodString;
     role: ZodEnum<{
        admin: "admin";
        editor: "editor";
        owner: "owner";
        viewer: "viewer";
     }>;
     status: ZodEnum<{
        active: "active";
        suspended: "suspended";
     }>;
  }, $strip>;
}, $strip>;
```

成员安全总览响应（`GET /admin/users/:id/security`；owner-only）。

只返回「有没有可用凭据/活跃会话」的治理事实，不返回恢复码明文、Passkey 公钥或会话 token。
