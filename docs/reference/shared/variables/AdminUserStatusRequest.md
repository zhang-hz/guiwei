# Variable: AdminUserStatusRequest

```ts
const AdminUserStatusRequest: ZodObject<{
  reason: ZodOptional<ZodString>;
}, $strict>;
```

管理端停用/启用账号请求（`POST /admin/users/:id/suspend|resume`）。

停用语义：状态置 `suspended`、吊销该账号全部会话、后续登录被拒绝（明确错误码，不返回
假成功）；恢复语义：状态置 `active`，不恢复旧会话（需重新登录）。
