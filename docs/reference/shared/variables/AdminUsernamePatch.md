# Variable: AdminUsernamePatch

```ts
const AdminUsernamePatch: ZodObject<{
  loginId: ZodString;
}, $strict>;
```

管理端改用户名请求（保存即生效；不影响现有会话）。
