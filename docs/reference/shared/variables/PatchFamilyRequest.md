# Variable: PatchFamilyRequest

```ts
const PatchFamilyRequest: ZodObject<{
  name: ZodOptional<ZodString>;
  settings: ZodOptional<ZodObject<{
     ai: ZodOptional<ZodObject<{
        enabled: ZodOptional<ZodBoolean>;
     }, $strip>>;
     appearance: ZodOptional<ZodObject<{
        glass: ZodOptional<ZodEnum<{
           full: ...;
           opaque: ...;
           reduced: ...;
        }>>;
        mood: ZodOptional<ZodEnum<{
           dusk: ...;
           porcelain: ...;
           studio: ...;
        }>>;
        reduceMotion: ZodOptional<ZodBoolean>;
     }, $strip>>;
     capacity: ZodOptional<ZodObject<{
        defaultProfile: ZodOptional<ZodEnum<{
           basket: ...;
           box: ...;
           divider: ...;
           drawer: ...;
           hanging: ...;
           shelf: ...;
           stack: ...;
        }>>;
        points: ZodOptional<ZodRecord<ZodString, ZodNumber>>;
     }, $strip>>;
     catalog: ZodOptional<ZodObject<{
        enabled: ZodOptional<ZodBoolean>;
     }, $strip>>;
     inventory: ZodOptional<ZodObject<{
        expiredLotPolicy: ZodOptional<ZodEnum<{
           block: ...;
           warn: ...;
        }>>;
        expiringWarnDays: ZodOptional<ZodNumber>;
        lotsEnabledByDefault: ZodOptional<ZodBoolean>;
        lowRatio: ZodOptional<ZodNumber>;
     }, $strip>>;
     model: ZodOptional<ZodObject<{
        allowFamilyGeneration: ZodOptional<ZodBoolean>;
     }, $strip>>;
     notifications: ZodOptional<ZodObject<{
        borrowDue: ZodOptional<ZodBoolean>;
        dismissQuietDays: ZodOptional<ZodNumber>;
        expiring: ZodOptional<ZodBoolean>;
        inbox: ZodOptional<ZodBoolean>;
        lowStock: ZodOptional<ZodBoolean>;
        quietHours: ZodOptional<ZodNullable<ZodObject<..., ...>>>;
     }, $strip>>;
     timezone: ZodOptional<ZodString>;
  }, $strict>>;
  timezone: ZodOptional<ZodString>;
}, $strict>;
```

PATCH 家庭请求（`If-Match` 必填；settings 深合并，未提供键不变）。
