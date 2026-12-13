# Variable: PatchMemberRequest

```ts
const PatchMemberRequest: ZodObject<{
  aiEnabled: ZodOptional<ZodBoolean>;
  nickname: ZodOptional<ZodNullable<ZodString>>;
  role: ZodOptional<ZodEnum<{
     admin: "admin";
     editor: "editor";
     viewer: "viewer";
  }>>;
}, $strict>;
```

PATCH 成员请求（管理权限；owner 不可授予，最后一个 owner 不可降级）。
