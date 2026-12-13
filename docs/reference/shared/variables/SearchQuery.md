# Variable: SearchQuery

```ts
const SearchQuery: ZodObject<{
  cabinetId: ZodOptional<ZodString>;
  category: ZodOptional<ZodString>;
  containerId: ZodOptional<ZodString>;
  cursor: ZodOptional<ZodString>;
  favorite: ZodOptional<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
  q: ZodString;
  roomId: ZodOptional<ZodString>;
  status: ZodOptional<ZodEnum<{
     discarded: "discarded";
     donated: "donated";
     lent: "lent";
     lost: "lost";
     stored: "stored";
     wishlist: "wishlist";
  }>>;
  tag: ZodOptional<ZodString>;
}, $strict>;
```

检索查询参数（关键词 + 位置/分类/标签/状态/收藏筛选，游标分页 limit ≤50）。
