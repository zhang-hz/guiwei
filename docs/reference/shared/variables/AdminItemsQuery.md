# Variable: AdminItemsQuery

```ts
const AdminItemsQuery: ZodObject<{
  borrowed: ZodOptional<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
  cabinetId: ZodOptional<ZodString>;
  category: ZodOptional<ZodString>;
  categoryId: ZodOptional<ZodString>;
  cellKey: ZodOptional<ZodString>;
  containerId: ZodOptional<ZodString>;
  cursor: ZodOptional<ZodString>;
  expiring: ZodOptional<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
  favorite: ZodOptional<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
  filter: ZodOptional<ZodEnum<{
     expiring: "expiring";
     inbox: "inbox";
     low: "low";
  }>>;
  inbox: ZodOptional<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
  low: ZodOptional<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
  lowOnly: ZodOptional<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
  q: ZodOptional<ZodString>;
  roomId: ZodOptional<ZodString>;
  sort: ZodDefault<ZodEnum<{
     createdAt: "createdAt";
     name: "name";
     updatedAt: "updatedAt";
  }>>;
  status: ZodOptional<ZodEnum<{
     discarded: "discarded";
     donated: "donated";
     lent: "lent";
     lost: "lost";
     stored: "stored";
     wishlist: "wishlist";
  }>>;
  tag: ZodOptional<ZodString>;
  tagId: ZodOptional<ZodString>;
  trash: ZodOptional<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
}, $strict>;
```

管理台物品表格查询（复用物品查询 + 管理端排序/筛选 + total 展示）。
