# Variable: PreferencesResponse

```ts
const PreferencesResponse: ZodObject<{
  preferences: ZodObject<{
     notificationPrefs: ZodObject<{
        mutedKinds: ZodDefault<ZodArray<ZodEnum<{
           expired: "expired";
           expiring: "expiring";
           inbox: "inbox";
           low_stock: "low_stock";
           system: "system";
        }>>>;
     }, $strip>;
     recentSearches: ZodArray<ZodString>;
  }, $strip>;
}, $strip>;
```

成员偏好响应（按成员隔离；最近搜索跨设备同步）。
