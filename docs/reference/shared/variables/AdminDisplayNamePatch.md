# Variable: AdminDisplayNamePatch

```ts
const AdminDisplayNamePatch: ZodObject<{
  displayName: ZodString;
}, $strict>;
```

管理端改显示名请求（账号级 `users.display_name`；不影响登录名）。
