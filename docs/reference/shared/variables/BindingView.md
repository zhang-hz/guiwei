# Variable: BindingView

```ts
const BindingView: ZodObject<{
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
}, $strip>;
```

绑定历史行（只关闭不删除；实体硬删后仍保留）。
