# Variable: LabelPrintView

```ts
const LabelPrintView: ZodObject<{
  action: ZodEnum<{
     exported: "exported";
     shared: "shared";
     stuck: "stuck";
  }>;
  actorName: ZodNullable<ZodString>;
  canReprint: ZodBoolean;
  code: ZodString;
  codeId: ZodUUID;
  createdAt: ZodISODateTime;
  disabledReason: ZodNullable<ZodEnum<{
     entity_deleted: "entity_deleted";
     entity_missing: "entity_missing";
     retired: "retired";
  }>>;
  entityId: ZodUUID;
  entityNameSnapshot: ZodString;
  entityType: ZodEnum<{
     container: "container";
     item: "item";
  }>;
  fieldsSnapshot: ZodObject<{
     displayWidths: ZodObject<{
        footer: ZodNumber;
        location: ZodNumber;
        meta: ZodNumber;
        name: ZodNumber;
     }, $strip>;
     footer: ZodNullable<ZodString>;
     location: ZodNullable<ZodString>;
     meta: ZodNullable<ZodString>;
     name: ZodString;
     shortCode: ZodString;
  }, $strip>;
  heightDots: ZodNumber;
  id: ZodUUID;
  rendererVersion: ZodString;
  renderKey: ZodString;
  templateId: ZodNullable<ZodUUID>;
  templateNameSnapshot: ZodString;
  templateSnapshot: ZodObject<{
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
  variant: ZodEnum<{
     batch_pdf: "batch_pdf";
     label_pdf: "label_pdf";
     png_1x: "png_1x";
     png_2x: "png_2x";
  }>;
  widthDots: ZodNumber;
}, $strip>;
```

记录视图：动作/变体/快照 + 重打门禁；快照为历史冻结副本。
