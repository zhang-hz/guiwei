# Variable: CreateLabelTemplateRequest

```ts
const CreateLabelTemplateRequest: ZodObject<{
  copyFromId: ZodOptional<ZodUUID>;
  kind: ZodEnum<{
     container: "container";
     item: "item";
  }>;
  name: ZodOptional<ZodString>;
  spec: ZodOptional<ZodObject<{
     dpi: ZodLiteral<203>;
     fields: ZodObject<{
        footer: ZodDefault<ZodObject<{
           enabled: ZodDefault<...>;
           sizePt: ZodDefault<...>;
           text: ZodDefault<...>;
        }, $strict>>;
        location: ZodDefault<ZodObject<{
           align: ZodDefault<...>;
           enabled: ZodDefault<...>;
           maxLines: ZodDefault<...>;
           sizePt: ZodDefault<...>;
        }, $strict>>;
        meta: ZodDefault<ZodObject<{
           enabled: ZodDefault<...>;
           sizePt: ZodDefault<...>;
        }, $strict>>;
        name: ZodDefault<ZodObject<{
           align: ZodDefault<...>;
           enabled: ZodDefault<...>;
           maxLines: ZodDefault<...>;
           sizePt: ZodDefault<...>;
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
           x: ZodDefault<...>;
           y: ZodDefault<...>;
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
  }, $strict>>;
}, $strict>;
```

新建模板请求：`spec` 与 `copyFromId` 至少给一个；UI 唯一路径是复制系统/家庭模板。
