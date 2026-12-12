# Variable: CodesQuery

```ts
const CodesQuery: ZodObject<{
  cabinetId: ZodOptional<ZodUUID>;
  contentUpdated: ZodOptional<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
  cursor: ZodOptional<ZodString>;
  entityId: ZodOptional<ZodUUID>;
  entityType: ZodOptional<ZodEnum<{
     container: "container";
     item: "item";
  }>>;
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
  printState: ZodOptional<ZodEnum<{
     contentUpdated: "contentUpdated";
     exported: "exported";
     noCode: "noCode";
     retired: "retired";
     stuck: "stuck";
     unprinted: "unprinted";
  }>>;
  q: ZodOptional<ZodString>;
  roomId: ZodOptional<ZodUUID>;
}, $strict>;
```

实体列表查询（`GET /codes`，实体口径）；`entityId` 必须与 `entityType` 同传。
