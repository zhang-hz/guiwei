# Variable: AdminUserStatusResponse

```ts
const AdminUserStatusResponse: ZodObject<{
  revokedSessions: ZodNumber;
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

管理端账号状态变更响应（返回最新用户目录条目）。
