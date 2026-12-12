# Variable: PasskeyResponse

```ts
const PasskeyResponse: ZodObject<{
  passkey: ZodObject<{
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
}, $strip>;
```

单条 Passkey 变更响应（添加/重命名；不返回公钥）。
