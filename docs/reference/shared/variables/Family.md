# Variable: Family

```ts
const Family: ZodObject<{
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
           full: "full";
           opaque: "opaque";
           reduced: "reduced";
        }>;
        mood: ZodEnum<{
           dusk: "dusk";
           porcelain: "porcelain";
           studio: "studio";
        }>;
        reduceMotion: ZodBoolean;
     }, $strip>>;
     capacity: ZodPrefault<ZodObject<{
        defaultProfile: ZodEnum<{
           basket: "basket";
           box: "box";
           divider: "divider";
           drawer: "drawer";
           hanging: "hanging";
           shelf: "shelf";
           stack: "stack";
        }>;
        points: ZodRecord<ZodString, ZodNumber>;
     }, $strip>>;
     catalog: ZodPrefault<ZodObject<{
        enabled: ZodBoolean;
     }, $strip>>;
     inventory: ZodPrefault<ZodObject<{
        expiredLotPolicy: ZodEnum<{
           block: "block";
           warn: "warn";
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
        quietHours: ZodNullable<ZodObject<{
           end: ZodString;
           start: ZodString;
        }, $strip>>;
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
```

家庭 DTO（`GET /family` 内的 `family` 节点；`timezone` 是 `settings.timezone` 的读取快捷方式）。

端点引用：`POST /family`、`GET /family`、`PATCH /family` 的 `FamilyResponse.family`。
