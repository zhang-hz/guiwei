# Variable: LabelEntityListResponse

```ts
const LabelEntityListResponse: ZodObject<{
  hasMore: ZodBoolean;
  items: ZodArray<ZodObject<{
     code: ZodNullable<ZodObject<{
        code: ZodString;
        id: ZodUUID;
        retiredAt: ZodNullable<ZodISODateTime>;
        retiredReason: ZodNullable<ZodEnum<{
           entity_purged: ...;
           label_damaged: ...;
           label_lost: ...;
           manual: ...;
           replaced_by_transfer: ...;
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
  }, $strip>>;
  nextCursor: ZodNullable<ZodString>;
  total: ZodOptional<ZodNumber>;
}, $strip>;
```

实体列表分页响应（`GET /codes`；不带 total，用 summary）。
