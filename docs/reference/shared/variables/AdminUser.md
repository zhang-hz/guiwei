# Variable: AdminUser

```ts
const AdminUser: ZodObject<{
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
```

管理端用户目录条目（账号 + 当前家庭成员关系）。

端点引用：`GET /admin/users`（owner 只读）。
边界：只包含登录名、展示名、角色、账号状态与时间戳；不返回密码哈希、Passkey 凭据、会话或任何密钥。
