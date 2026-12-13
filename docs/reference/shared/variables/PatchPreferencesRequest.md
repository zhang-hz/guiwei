# Variable: PatchPreferencesRequest

```ts
const PatchPreferencesRequest: ZodObject<{
  notificationPrefs: ZodOptional<ZodObject<{
     mutedKinds: ZodDefault<ZodArray<ZodEnum<{
        expired: "expired";
        expiring: "expiring";
        inbox: "inbox";
        low_stock: "low_stock";
        system: "system";
     }>>>;
  }, $strip>>;
  recentSearches: ZodOptional<ZodArray<ZodString>>;
}, $strip>;
```

PATCH 成员偏好请求（部分更新）。
