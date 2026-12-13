# Variable: CodesSummaryView

```ts
const CodesSummaryView: ZodObject<{
  byType: ZodObject<{
     container: ZodObject<{
        contentUpdated: ZodNumber;
        exported: ZodNumber;
        noCode: ZodNumber;
        retired: ZodNumber;
        stuck: ZodNumber;
        total: ZodNumber;
        unprinted: ZodNumber;
     }, $strip>;
     item: ZodObject<{
        contentUpdated: ZodNumber;
        exported: ZodNumber;
        noCode: ZodNumber;
        retired: ZodNumber;
        stuck: ZodNumber;
        total: ZodNumber;
        unprinted: ZodNumber;
     }, $strip>;
  }, $strip>;
  codes: ZodObject<{
     active: ZodNumber;
     retired: ZodNumber;
  }, $strip>;
  contentUpdated: ZodNumber;
  entities: ZodObject<{
     exported: ZodNumber;
     noCode: ZodNumber;
     retired: ZodNumber;
     stuck: ZodNumber;
     unprinted: ZodNumber;
  }, $strip>;
  generatedAt: ZodISODateTime;
  scope: ZodObject<{
     cabinetId: ZodOptional<ZodUUID>;
     entityType: ZodOptional<ZodEnum<{
        container: "container";
        item: "item";
     }>>;
     roomId: ZodOptional<ZodUUID>;
  }, $strip>;
  total: ZodNumber;
}, $strip>;
```

汇总视图：实体口径分桶 + 码口径计数（`retired` 可 ≥ 实体 retired）。
