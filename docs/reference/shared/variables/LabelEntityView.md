# Variable: LabelEntityView

```ts
const LabelEntityView: ZodObject<{
  code: ZodNullable<ZodObject<{
     code: ZodString;
     id: ZodUUID;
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
  }, $strip>>;
  contentUpdated: ZodBoolean;
  entityCreatedAt: ZodISODateTime;
  entityDeleted: ZodBoolean;
  entityId: ZodUUID;
  entityName: ZodString;
  entityType: ZodEnum<{
     container: "container";
     item: "item";
  }>;
  locationShort: ZodNullable<ZodString>;
  printState: ZodEnum<{
     exported: "exported";
     noCode: "noCode";
     retired: "retired";
     stuck: "stuck";
     unprinted: "unprinted";
  }>;
  printSummary: ZodObject<{
     exportCount: ZodNumber;
     lastExportedAt: ZodNullable<ZodISODateTime>;
     stuckAt: ZodNullable<ZodISODateTime>;
  }, $strip>;
}, $strip>;
```

实体口径行：标签中心列表与批量页共用的标签实体视图。
