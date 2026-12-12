# Variable: LabelPrintListResponse

```ts
const LabelPrintListResponse: ZodObject<{
  hasMore: ZodBoolean;
  items: ZodArray<ZodObject<{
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
     variant: ZodEnum<{
        batch_pdf: "batch_pdf";
        label_pdf: "label_pdf";
        png_1x: "png_1x";
        png_2x: "png_2x";
     }>;
     widthDots: ZodNumber;
  }, $strip>>;
  nextCursor: ZodNullable<ZodString>;
  total: ZodNumber;
}, $strip>;
```

打印记录分页响应（返回 `total` 供筛选 chip 计数）。
