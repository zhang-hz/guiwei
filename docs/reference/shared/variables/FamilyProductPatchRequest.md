# Variable: FamilyProductPatchRequest

```ts
const FamilyProductPatchRequest: ZodObject<{
  barcode: ZodOptional<ZodOptional<ZodNullable<ZodString>>>;
  brand: ZodOptional<ZodOptional<ZodNullable<ZodString>>>;
  category: ZodOptional<ZodOptional<ZodNullable<ZodString>>>;
  color: ZodOptional<ZodOptional<ZodNullable<ZodString>>>;
  description: ZodOptional<ZodOptional<ZodNullable<ZodString>>>;
  manufacturer: ZodOptional<ZodOptional<ZodNullable<ZodString>>>;
  name: ZodOptional<ZodString>;
  packaging: ZodOptional<ZodOptional<ZodNullable<ZodObject<{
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
  }, $strip>>>>;
  sizeCm: ZodOptional<ZodOptional<ZodNullable<ZodArray<ZodNumber>>>>;
  specs: ZodOptional<ZodDefault<ZodArray<ZodObject<{
     label: ZodString;
     value: ZodString;
  }, $strip>>>>;
  suggestedPlace: ZodOptional<ZodOptional<ZodNullable<ZodString>>>;
  suggestedStock: ZodOptional<ZodOptional<ZodNullable<ZodNumber>>>;
  tags: ZodOptional<ZodDefault<ZodArray<ZodString>>>;
}, $strict>;
```

PATCH 家庭商品请求（`If-Match` 必填；字段同写入请求但全部可选）。
