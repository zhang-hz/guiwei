# Variable: ItemsQuery

```ts
const ItemsQuery: ZodObject<{
  borrowed: ZodOptional<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
  cabinetId: ZodOptional<ZodString>;
  category: ZodOptional<ZodString>;
  categoryId: ZodOptional<ZodString>;
  cellKey: ZodOptional<ZodString>;
  containerId: ZodOptional<ZodString>;
  cursor: ZodOptional<ZodString>;
  expiring: ZodOptional<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
  favorite: ZodOptional<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
  inbox: ZodOptional<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
  low: ZodOptional<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
  q: ZodOptional<ZodString>;
  roomId: ZodOptional<ZodString>;
  sort: ZodDefault<ZodEnum<{
     createdAt: "createdAt";
     lastUsedAt: "lastUsedAt";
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

物品列表查询参数（游标分页 + 状态/位置/分类/标签/收藏/风险/待归位/回收站筛选）。
