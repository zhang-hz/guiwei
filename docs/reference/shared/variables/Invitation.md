# Variable: Invitation

```ts
const Invitation: ZodObject<{
  createdAt: ZodISODateTime;
  expiresAt: ZodISODateTime;
  id: ZodString;
  maxUses: ZodNumber;
  revokedAt: ZodNullable<ZodISODateTime>;
  role: ZodEnum<{
     editor: "editor";
     viewer: "viewer";
  }>;
  tokenPrefix: ZodString;
  usedCount: ZodNumber;
}, $strip>;
```

邀请条目（不返回 token 明文）。
