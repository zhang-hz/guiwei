# Variable: CreateItemRequest

```ts
const CreateItemRequest: ZodObject<{
  attributes: ZodDefault<ZodRecord<ZodString, ZodUnknown>>;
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
  inventory: ZodOptional<ZodNullable<ZodObject<{
     lowThreshold: ZodOptional<ZodNullable<ZodNumber>>;
     total: ZodNumber;
     unit: ZodString;
  }, $strip>>>;
  lots: ZodDefault<ZodArray<ZodObject<{
     batchNo: ZodNullable<ZodString>;
     expiresAt: ZodNullable<ZodString>;
     note: ZodNullable<ZodString>;
     quantity: ZodNumber;
  }, $strip>>>;
  manufacturer: ZodOptional<ZodNullable<ZodString>>;
  material: ZodOptional<ZodNullable<ZodString>>;
  model: ZodOptional<ZodNullable<ZodObject<{
     modelId: ZodString;
     overrides: ZodOptional<ZodObject<{
        params: ZodOptional<ZodRecord<..., ...>>;
        primaryColor: ZodOptional<ZodString>;
        rotationY: ZodOptional<ZodNumber>;
        scale: ZodOptional<ZodNumber>;
     }, $strip>>;
     revisionDigest: ZodString;
  }, $strip>>>;
  modelName: ZodOptional<ZodNullable<ZodString>>;
  name: ZodString;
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
  photoFileIds: ZodDefault<ZodArray<ZodString>>;
  placement: ZodDefault<ZodUnion<readonly [ZodObject<{
     cellKey: ZodString;
   }, $strip>, ZodObject<{
     containerId: ZodString;
   }, $strip>, ZodObject<{
     inbox: ZodLiteral<true>;
  }, $strip>]>>;
  purchaseDate: ZodOptional<ZodNullable<ZodString>>;
  purchasePriceCents: ZodOptional<ZodNullable<ZodNumber>>;
  quantity: ZodDefault<ZodNumber>;
  specs: ZodDefault<ZodArray<ZodObject<{
     label: ZodString;
     value: ZodString;
  }, $strip>>>;
  splitFromItemId: ZodOptional<ZodNullable<ZodString>>;
  tagIds: ZodDefault<ZodArray<ZodString>>;
  unit: ZodDefault<ZodString>;
  warrantyUntil: ZodOptional<ZodNullable<ZodString>>;
}, $strict>;
```

创建物品请求（幂等键必填；`placement` 缺省为待归位）。
