# Variable: InvitePreviewResponse

```ts
const InvitePreviewResponse: ZodObject<{
  expiresAt: ZodISODateTime;
  familyName: ZodString;
  inviterName: ZodString;
  reason: ZodNullable<ZodEnum<{
     exhausted: "exhausted";
     expired: "expired";
     revoked: "revoked";
  }>>;
  role: ZodEnum<{
     editor: "editor";
     viewer: "viewer";
  }>;
  valid: ZodBoolean;
}, $strip>;
```

邀请预览响应（公开端点，仅暴露最低必要信息）。
