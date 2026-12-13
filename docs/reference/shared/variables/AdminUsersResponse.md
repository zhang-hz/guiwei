# Variable: AdminUsersResponse

```ts
const AdminUsersResponse: ZodObject<{
  items: ZodArray<ZodObject<{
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
  }, $strip>>;
}, $strip>;
```

管理端用户目录响应（家庭内全部有效账号，按加入时间升序）。
