# Variable: SessionResponse

```ts
const SessionResponse: ZodObject<{
  family: ZodNullable<ZodObject<{
     id: ZodString;
     name: ZodString;
     ownerUserId: ZodString;
     role: ZodEnum<{
        admin: "admin";
        editor: "editor";
        owner: "owner";
        viewer: "viewer";
     }>;
  }, $strip>>;
  features: ZodObject<{
     aiAvailable: ZodBoolean;
     aiEnabled: ZodBoolean;
     catalogEnabled: ZodBoolean;
     modelStudio: ZodBoolean;
  }, $strip>;
  recoveryCodes: ZodOptional<ZodArray<ZodString>>;
  recoveryCodesRemaining: ZodOptional<ZodNumber>;
  session: ZodObject<{
     authMethod: ZodOptional<ZodNullable<ZodString>>;
     createdAt: ZodISODateTime;
     deviceLabel: ZodOptional<ZodNullable<ZodString>>;
     expiresAt: ZodISODateTime;
     id: ZodString;
  }, $strip>;
  user: ZodObject<{
     displayName: ZodString;
     id: ZodString;
     loginId: ZodString;
     timezone: ZodString;
  }, $strip>;
}, $strip>;
```

会话响应：当前会话、用户、家庭摘要、能力开关与（首次的）恢复码。
