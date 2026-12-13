# Variable: LabelPrintListQuery

```ts
const LabelPrintListQuery: ZodObject<{
  action: ZodOptional<ZodEnum<{
     exported: "exported";
     shared: "shared";
  }>>;
  codeId: ZodOptional<ZodUUID>;
  cursor: ZodOptional<ZodString>;
  entityId: ZodOptional<ZodUUID>;
  entityType: ZodOptional<ZodEnum<{
     container: "container";
     item: "item";
  }>>;
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
  range: ZodDefault<ZodEnum<{
     "7d": "7d";
     all: "all";
     today: "today";
  }>>;
}, $strict>;
```

记录列表查询：码/实体/动作/时间范围 + 游标。
