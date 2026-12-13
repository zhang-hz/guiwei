# Variable: LabelTemplateListResponse

```ts
const LabelTemplateListResponse: ZodObject<{
  items: ZodArray<ZodObject<{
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
           footer: ZodDefault<ZodObject<..., ...>>;
           location: ZodDefault<ZodObject<..., ...>>;
           meta: ZodDefault<ZodObject<..., ...>>;
           name: ZodDefault<ZodObject<..., ...>>;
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
           calibratedAt: ZodDefault<ZodNullable<...>>;
           material: ZodDefault<ZodEnum<...>>;
           note: ZodDefault<ZodString>;
           offsetDots: ZodDefault<ZodObject<..., ...>>;
           paper: ZodDefault<ZodEnum<...>>;
           presetId: ZodEnum<{
              custom: ...;
              "media-30x40-gap": ...;
              "media-40x30-gap": ...;
              "media-45x30-gap": ...;
              "media-48x30-gap": ...;
              "media-48x40-gap": ...;
           }>;
           print: ZodObject<{
              heightCorrectionPermille: ...;
              heightMm: ...;
              widthCorrectionPermille: ...;
              widthMm: ...;
           }, $strict>;
        }, $strict>;
        size: ZodObject<{
           heightDots: ZodNumber;
           widthDots: ZodNumber;
        }, $strict>;
     }, $strict>;
     system: ZodBoolean;
     updatedAt: ZodISODateTime;
  }, $strip>>;
}, $strip>;
```

模板列表响应（系统在前、家庭在后，默认模板已标记）。
