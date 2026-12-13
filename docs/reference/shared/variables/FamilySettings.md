# Variable: FamilySettings

```ts
const FamilySettings: ZodObject<{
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
```

家庭设置（`families.settings`，JSONB，Zod 校验唯一来源）。

端点引用：`GET /family`、`PATCH /family`（深合并）、`POST /family`。
约束：`timezone` 为 IANA 名称且是家庭时区唯一权威；其余键缺省时按 schema 默认值补齐。
