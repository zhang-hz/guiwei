# Variable: PasskeySummary

```ts
const PasskeySummary: ZodObject<{
  backupEligible: ZodBoolean;
  createdAt: ZodISODateTime;
  createdVia: ZodOptional<ZodEnum<{
     device_add: "device_add";
     recovery: "recovery";
     registration: "registration";
     unknown: "unknown";
  }>>;
  deviceName: ZodString;
  id: ZodString;
  label: ZodOptional<ZodNullable<ZodString>>;
  lastUsedAt: ZodNullable<ZodISODateTime>;
  transports: ZodArray<ZodString>;
}, $strip>;
```

Passkey 凭证摘要（管理列表用；**绝不返回公钥或凭据私密数据**）。

端点引用：`GET /auth/passkeys`。
