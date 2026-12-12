# Variable: CodeView

```ts
const CodeView: ZodObject<{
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
  updatedAt: ZodISODateTime;
}, $strip>;
```

码视图（`POST /codes` 201、`POST /codes/:id/retire` 200）。
