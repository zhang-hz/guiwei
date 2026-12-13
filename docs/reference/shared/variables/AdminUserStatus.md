# Variable: AdminUserStatus

```ts
const AdminUserStatus: ZodEnum<{
  active: "active";
  suspended: "suspended";
}>;
```

管理端账号状态（`users.status` 的可展示子集；软删账号不出现在用户目录）。
