# Variable: TransferCodeResponse

```ts
const TransferCodeResponse: ZodObject<{
  code: ZodObject<{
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
  from: ZodObject<{
     entityId: ZodUUID;
     entityName: ZodString;
     entityType: ZodEnum<{
        container: "container";
        item: "item";
     }>;
  }, $strip>;
  idempotent: ZodOptional<ZodBoolean>;
  replaced: ZodNullable<ZodObject<{
     code: ZodString;
     codeId: ZodUUID;
     retiredAt: ZodISODateTime;
  }, $strip>>;
  to: ZodObject<{
     entityId: ZodUUID;
     entityName: ZodString;
     entityType: ZodEnum<{
        container: "container";
        item: "item";
     }>;
  }, $strip>;
}, $strip>;
```

转移响应：来源/目标 + 被替换的目标旧码；`idempotent` 标记重复提交命中。
