# Variable: PatchItemRequest

```ts
const PatchItemRequest: ZodObject<{
  attributes: ZodOptional<ZodRecord<ZodString, ZodUnknown>>;
  barcode: ZodOptional<ZodNullable<ZodString>>;
  brand: ZodOptional<ZodNullable<ZodString>>;
  categoryId: ZodOptional<ZodNullable<ZodString>>;
  color: ZodOptional<ZodNullable<ZodString>>;
  currency: ZodOptional<ZodNullable<ZodString>>;
  description: ZodOptional<ZodNullable<ZodString>>;
  dimensionsCm: ZodOptional<ZodNullable<ZodObject<{
     d: ZodNumber;
     h: ZodNumber;
     w: ZodNumber;
  }, $strip>>>;
  expiresAt: ZodOptional<ZodNullable<ZodString>>;
  manufacturer: ZodOptional<ZodNullable<ZodString>>;
  material: ZodOptional<ZodNullable<ZodString>>;
  modelName: ZodOptional<ZodNullable<ZodString>>;
  name: ZodOptional<ZodString>;
  packaging: ZodOptional<ZodNullable<ZodObject<{
     base: ZodString;
     inner: ZodString;
     level: ZodEnum<{
        base: "base";
        inner: "inner";
        outer: "outer";
     }>;
     outer: ZodString;
     perInner: ZodNumber;
     perOuter: ZodNumber;
  }, $strip>>>;
  purchaseDate: ZodOptional<ZodNullable<ZodString>>;
  purchasePriceCents: ZodOptional<ZodNullable<ZodNumber>>;
  quantity: ZodOptional<ZodNumber>;
  specs: ZodOptional<ZodArray<ZodObject<{
     label: ZodString;
     value: ZodString;
  }, $strip>>>;
  status: ZodOptional<ZodEnum<{
     discarded: "discarded";
     donated: "donated";
     lost: "lost";
     stored: "stored";
     wishlist: "wishlist";
  }>>;
  tagIds: ZodOptional<ZodArray<ZodString>>;
  unit: ZodOptional<ZodString>;
  warrantyUntil: ZodOptional<ZodNullable<ZodString>>;
}, $strict>;
```

PATCH 物品请求（`If-Match` 必填；不含位置/照片/库存/批次）。
