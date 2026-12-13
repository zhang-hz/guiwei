# Variable: CodeRetiredReason

```ts
const CodeRetiredReason: ZodEnum<{
  entity_purged: "entity_purged";
  label_damaged: "label_damaged";
  label_lost: "label_lost";
  manual: "manual";
  replaced_by_transfer: "replaced_by_transfer";
}>;
```

退役原因；API 只接受前三个，`replaced_by_transfer` 由转移事务写，`entity_purged` 由删除触发器写。
