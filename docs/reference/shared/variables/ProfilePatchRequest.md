# Variable: ProfilePatchRequest

```ts
const ProfilePatchRequest: ZodObject<{
  displayName: ZodString;
}, $strict>;
```

自助修改账号资料请求（`PATCH /auth/profile`）。

目前只允许显示名：登录名涉及唯一性与会话/审计引用，不走自助改名；角色/家庭由家庭治理端点负责。
