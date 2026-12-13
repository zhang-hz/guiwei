# Variable: InvitationListResponse

```ts
const InvitationListResponse: ZodObject<{
  hasMore: ZodBoolean;
  items: ZodArray<ZodObject<{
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
  }, $strip>>;
  pendingCount: ZodNumber;
  total: ZodNumber;
}, $strip>;
```

邀请列表响应（管理权限）。
