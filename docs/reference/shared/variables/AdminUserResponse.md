# Variable: AdminUserResponse

```ts
const AdminUserResponse: ZodObject<{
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

管理端单个用户响应（添加用户与改用户名返回）。
