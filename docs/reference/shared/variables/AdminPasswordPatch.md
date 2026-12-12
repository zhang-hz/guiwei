# Variable: AdminPasswordPatch

```ts
const AdminPasswordPatch: ZodObject<{
  password: ZodString;
}, $strict>;
```

管理端改密码请求（管理员直接设置新密码；不需要旧密码）。
