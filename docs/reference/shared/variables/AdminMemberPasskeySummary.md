# Variable: AdminMemberPasskeySummary

```ts
const AdminMemberPasskeySummary: ZodObject<{
  createdAt: ZodISODateTime;
  deviceName: ZodString;
  id: ZodString;
  lastUsedAt: ZodNullable<ZodISODateTime>;
  transports: ZodArray<ZodString>;
}, $strip>;
```

成员登录方式摘要（Passkey；不含公钥/凭据 id 全文）。
