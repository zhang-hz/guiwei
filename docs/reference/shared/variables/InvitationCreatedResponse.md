# Variable: InvitationCreatedResponse

```ts
const InvitationCreatedResponse: ZodObject<{
  invitation: ZodObject<{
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
  token: ZodString;
}, $strip>;
```

创建邀请响应；`token` 明文仅本次返回。
