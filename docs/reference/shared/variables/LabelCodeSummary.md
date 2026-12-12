# Variable: LabelCodeSummary

```ts
const LabelCodeSummary: ZodObject<{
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
}, $strip>;
```

码摘要（实体行/记录行内嵌）：码串 + 状态 + 退役信息。
