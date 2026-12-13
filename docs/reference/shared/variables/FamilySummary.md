# Variable: FamilySummary

```ts
const FamilySummary: ZodObject<{
  id: ZodString;
  name: ZodString;
  ownerUserId: ZodString;
  role: ZodEnum<{
     admin: "admin";
     editor: "editor";
     owner: "owner";
     viewer: "viewer";
  }>;
}, $strip>;
```

家庭摘要（会话响应内嵌）；`role` 不含历史兼容值 `child`。
