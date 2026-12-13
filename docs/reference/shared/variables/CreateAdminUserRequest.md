# Variable: CreateAdminUserRequest

```ts
const CreateAdminUserRequest: ZodObject<{
  displayName: ZodString;
  loginId: ZodString;
  password: ZodString;
  role: ZodDefault<ZodEnum<{
     admin: "admin";
     editor: "editor";
     viewer: "viewer";
  }>>;
}, $strict>;
```

管理端添加用户请求：一次创建账号并加入当前家庭。

端点引用：`POST /admin/users`。
约束：密码为直接设置值（12–128 位），服务端用 Argon2id 保存且不回传；角色不接受 owner
（所有权只能通过所有权转移变更）。
