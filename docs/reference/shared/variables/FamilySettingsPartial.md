# Variable: FamilySettingsPartial

```ts
const FamilySettingsPartial: ZodObject<{
  ai: ZodOptional<ZodObject<{
     enabled: ZodOptional<ZodBoolean>;
  }, $strip>>;
  appearance: ZodOptional<ZodObject<{
     glass: ZodOptional<ZodEnum<{
        full: "full";
        opaque: "opaque";
        reduced: "reduced";
     }>>;
     mood: ZodOptional<ZodEnum<{
        dusk: "dusk";
        porcelain: "porcelain";
        studio: "studio";
     }>>;
     reduceMotion: ZodOptional<ZodBoolean>;
  }, $strip>>;
  capacity: ZodOptional<ZodObject<{
     defaultProfile: ZodOptional<ZodEnum<{
        basket: "basket";
        box: "box";
        divider: "divider";
        drawer: "drawer";
        hanging: "hanging";
        shelf: "shelf";
        stack: "stack";
     }>>;
     points: ZodOptional<ZodRecord<ZodString, ZodNumber>>;
  }, $strip>>;
  catalog: ZodOptional<ZodObject<{
     enabled: ZodOptional<ZodBoolean>;
  }, $strip>>;
  inventory: ZodOptional<ZodObject<{
     expiredLotPolicy: ZodOptional<ZodEnum<{
        block: "block";
        warn: "warn";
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
     quietHours: ZodOptional<ZodNullable<ZodObject<{
        end: ZodString;
        start: ZodString;
     }, $strip>>>;
  }, $strip>>;
  timezone: ZodOptional<ZodString>;
}, $strict>;
```

家庭设置的部分更新形状（PATCH 深合并输入）。

## Remarks

等价的深部分语义：仅顶层键可选，未提供的子键保持不变，不套用默认值；
因此 PATCH 不会把缺省键意外重置为默认值。
