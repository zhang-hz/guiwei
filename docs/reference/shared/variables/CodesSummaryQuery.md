# Variable: CodesSummaryQuery

```ts
const CodesSummaryQuery: ZodObject<{
  cabinetId: ZodOptional<ZodUUID>;
  entityType: ZodOptional<ZodEnum<{
     container: "container";
     item: "item";
  }>>;
  roomId: ZodOptional<ZodUUID>;
}, $strict>;
```

汇总查询（`GET /codes/summary`）。
