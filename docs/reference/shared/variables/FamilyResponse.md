# Variable: FamilyResponse

```ts
const FamilyResponse: ZodObject<{
  family: ZodObject<{
     createdAt: ZodISODateTime;
     deletionScheduledAt: ZodNullable<ZodISODateTime>;
     id: ZodString;
     memberCount: ZodNumber;
     name: ZodString;
     settings: ZodObject<{
        ai: ZodPrefault<ZodObject<{
           enabled: ZodBoolean;
        }, $strip>>;
        appearance: ZodPrefault<ZodObject<{
           glass: ZodEnum<{
              full: ...;
              opaque: ...;
              reduced: ...;
           }>;
           mood: ZodEnum<{
              dusk: ...;
              porcelain: ...;
              studio: ...;
           }>;
           reduceMotion: ZodBoolean;
        }, $strip>>;
        capacity: ZodPrefault<ZodObject<{
           defaultProfile: ZodEnum<{
              basket: ...;
              box: ...;
              divider: ...;
              drawer: ...;
              hanging: ...;
              shelf: ...;
              stack: ...;
           }>;
           points: ZodRecord<ZodString, ZodNumber>;
        }, $strip>>;
        catalog: ZodPrefault<ZodObject<{
           enabled: ZodBoolean;
        }, $strip>>;
        inventory: ZodPrefault<ZodObject<{
           expiredLotPolicy: ZodEnum<{
              block: ...;
              warn: ...;
           }>;
           expiringWarnDays: ZodNumber;
           lotsEnabledByDefault: ZodBoolean;
           lowRatio: ZodNumber;
        }, $strip>>;
        model: ZodPrefault<ZodObject<{
           allowFamilyGeneration: ZodBoolean;
        }, $strip>>;
        notifications: ZodPrefault<ZodObject<{
           borrowDue: ZodBoolean;
           dismissQuietDays: ZodNumber;
           expiring: ZodBoolean;
           inbox: ZodBoolean;
           lowStock: ZodBoolean;
           quietHours: ZodNullable<ZodObject<..., ...>>;
        }, $strip>>;
        timezone: ZodPrefault<ZodString>;
     }, $strip>;
     status: ZodEnum<{
        active: "active";
        deleted: "deleted";
        pending_deletion: "pending_deletion";
     }>;
     timezone: ZodString;
     version: ZodNumber;
  }, $strip>;
}, $strip>;
```

家庭详情响应（`timezone` 为 `settings.timezone` 的读取快捷方式，不双写）。
