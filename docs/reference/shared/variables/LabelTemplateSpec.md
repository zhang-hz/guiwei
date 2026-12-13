# Variable: LabelTemplateSpec

```ts
const LabelTemplateSpec: ZodObject<{
  dpi: ZodLiteral<203>;
  fields: ZodObject<{
     footer: ZodDefault<ZodObject<{
        enabled: ZodDefault<ZodBoolean>;
        sizePt: ZodDefault<ZodNumber>;
        text: ZodDefault<ZodString>;
     }, $strict>>;
     location: ZodDefault<ZodObject<{
        align: ZodDefault<ZodEnum<{
           center: "center";
           left: "left";
        }>>;
        enabled: ZodDefault<ZodBoolean>;
        maxLines: ZodDefault<ZodNumber>;
        sizePt: ZodDefault<ZodNumber>;
     }, $strict>>;
     meta: ZodDefault<ZodObject<{
        enabled: ZodDefault<ZodBoolean>;
        sizePt: ZodDefault<ZodNumber>;
     }, $strict>>;
     name: ZodDefault<ZodObject<{
        align: ZodDefault<ZodEnum<{
           center: "center";
           left: "left";
        }>>;
        enabled: ZodDefault<ZodLiteral<true>>;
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
```

模板 `spec`：全部整数 dots；`format`/`dpi` 固定；`media` 为介质档案（不参与 renderKey）。
