# Variable: CreateInvitationRequest

```ts
const CreateInvitationRequest: ZodObject<{
  maxUses: ZodDefault<ZodNumber>;
  role: ZodEnum<{
     editor: "editor";
     viewer: "viewer";
  }>;
  ttlDays: ZodDefault<ZodNumber>;
}, $strict>;
```

创建邀请请求（角色仅 editor/viewer）。
