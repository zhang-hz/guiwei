# Variable: CodeDetailView

```ts
const CodeDetailView: ZodObject<{
  bindings: ZodArray<ZodObject<{
     boundAt: ZodISODateTime;
     closeReason: ZodNullable<ZodEnum<{
        entity_purged: "entity_purged";
        retired: "retired";
        transferred: "transferred";
     }>>;
     entityId: ZodUUID;
     entityNameSnapshot: ZodString;
     entityType: ZodEnum<{
        container: "container";
        item: "item";
     }>;
     id: ZodUUID;
     unboundAt: ZodNullable<ZodISODateTime>;
  }, $strip>>;
  code: ZodString;
  createdAt: ZodISODateTime;
  entityId: ZodUUID;
  entityName: ZodString;
  entityType: ZodEnum<{
     container: "container";
     item: "item";
  }>;
  id: ZodUUID;
  locationShort: ZodNullable<ZodString>;
  printSummary: ZodObject<{
     contentUpdated: ZodBoolean;
     exportCount: ZodNumber;
     lastExportedAt: ZodNullable<ZodISODateTime>;
     state: ZodEnum<{
        exported: "exported";
        retired: "retired";
        stuck: "stuck";
        unprinted: "unprinted";
     }>;
     stuckAt: ZodNullable<ZodISODateTime>;
  }, $strip>;
  recentPrints: ZodArray<ZodObject<{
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
  retiredAt: ZodNullable<ZodISODateTime>;
  retiredReason: ZodNullable<ZodEnum<{
     entity_purged: "entity_purged";
     label_damaged: "label_damaged";
     label_lost: "label_lost";
     manual: "manual";
     replaced_by_transfer: "replaced_by_transfer";
  }>>;
  state: ZodEnum<{
     active: "active";
     retired: "retired";
  }>;
  template: ZodObject<{
     id: ZodUUID;
     name: ZodString;
     spec: ZodObject<{
        dpi: ZodLiteral<203>;
        fields: ZodObject<{
           footer: ZodDefault<ZodObject<{
              enabled: ...;
              sizePt: ...;
              text: ...;
           }, $strict>>;
           location: ZodDefault<ZodObject<{
              align: ...;
              enabled: ...;
              maxLines: ...;
              sizePt: ...;
           }, $strict>>;
           meta: ZodDefault<ZodObject<{
              enabled: ...;
              sizePt: ...;
           }, $strict>>;
           name: ZodDefault<ZodObject<{
              align: ...;
              enabled: ...;
              maxLines: ...;
              sizePt: ...;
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
              synthetic: ...;
              thermal: ...;
           }>>;
           note: ZodDefault<ZodString>;
           offsetDots: ZodDefault<ZodObject<{
              x: ...;
              y: ...;
           }, $strict>>;
           paper: ZodDefault<ZodEnum<{
              continuous: ...;
              gap: ...;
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
              heightCorrectionPermille: ZodDefault<...>;
              heightMm: ZodNumber;
              widthCorrectionPermille: ZodDefault<...>;
              widthMm: ZodNumber;
           }, $strict>;
        }, $strict>;
        size: ZodObject<{
           heightDots: ZodNumber;
           widthDots: ZodNumber;
        }, $strict>;
     }, $strict>;
     system: ZodBoolean;
  }, $strip>;
  updatedAt: ZodISODateTime;
}, $strip>;
```

码详情视图：绑定历史 + 最近 20 条导出/分享记录 + 当前默认模板摘要。
