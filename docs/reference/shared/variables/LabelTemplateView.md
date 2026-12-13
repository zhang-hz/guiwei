# Variable: LabelTemplateView

```ts
const LabelTemplateView: ZodObject<{
  createdAt: ZodISODateTime;
  familyId: ZodNullable<ZodUUID>;
  id: ZodUUID;
  isDefault: ZodBoolean;
  kind: ZodEnum<{
     container: "container";
     item: "item";
  }>;
  name: ZodString;
  spec: ZodObject<{
     dpi: ZodLiteral<203>;
     fields: ZodObject<{
        footer: ZodDefault<ZodObject<{
           enabled: ZodDefault<ZodBoolean>;
           sizePt: ZodDefault<ZodNumber>;
           text: ZodDefault<ZodString>;
        }, $strict>>;
        location: ZodDefault<ZodObject<{
           align: ZodDefault<ZodEnum<...>>;
           enabled: ZodDefault<ZodBoolean>;
           maxLines: ZodDefault<ZodNumber>;
           sizePt: ZodDefault<ZodNumber>;
        }, $strict>>;
        meta: ZodDefault<ZodObject<{
           enabled: ZodDefault<ZodBoolean>;
           sizePt: ZodDefault<ZodNumber>;
        }, $strict>>;
        name: ZodDefault<ZodObject<{
           align: ZodDefault<ZodEnum<...>>;
           enabled: ZodDefault<ZodLiteral<...>>;
           maxLines: ZodDefault<ZodNumber>;
           sizePt: ZodDefault<ZodNumber>;
        }, $strict>>;
        separator: ZodDefault<ZodBoolean>;
     }, $strict>;
     format: ZodLiteral<1>;
     kind: ZodEnum<{
        container: "container";
        item: "item";
     }>;
     layout: ZodEnum<{
        minimal: "minimal";
        standard: "standard";
     }>;
     media: ZodObject<{
        calibratedAt: ZodDefault<ZodNullable<ZodISODateTime>>;
        material: ZodDefault<ZodEnum<{
           synthetic: "synthetic";
           thermal: "thermal";
        }>>;
        note: ZodDefault<ZodString>;
        offsetDots: ZodDefault<ZodObject<{
           x: ZodDefault<ZodNumber>;
           y: ZodDefault<ZodNumber>;
        }, $strict>>;
        paper: ZodDefault<ZodEnum<{
           continuous: "continuous";
           gap: "gap";
        }>>;
        presetId: ZodEnum<{
           custom: "custom";
           "media-30x40-gap": "media-30x40-gap";
           "media-40x30-gap": "media-40x30-gap";
           "media-45x30-gap": "media-45x30-gap";
           "media-48x30-gap": "media-48x30-gap";
           "media-48x40-gap": "media-48x40-gap";
        }>;
        print: ZodObject<{
           heightCorrectionPermille: ZodDefault<ZodNumber>;
           heightMm: ZodNumber;
           widthCorrectionPermille: ZodDefault<ZodNumber>;
           widthMm: ZodNumber;
        }, $strict>;
     }, $strict>;
     size: ZodObject<{
        heightDots: ZodNumber;
        widthDots: ZodNumber;
     }, $strict>;
  }, $strict>;
  system: ZodBoolean;
  updatedAt: ZodISODateTime;
}, $strip>;
```

模板视图（系统 + 家庭模板同一形状；`familyId=null` 表示系统模板）。
