# Variable: PasskeyListResponse

```ts
const PasskeyListResponse: ZodObject<{
  passkeys: ZodArray<ZodObject<{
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
  }, $strip>>;
}, $strip>;
```

Passkey 列表响应（不返回公钥）。
