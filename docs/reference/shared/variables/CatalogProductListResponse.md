# Variable: CatalogProductListResponse

```ts
const CatalogProductListResponse: ZodObject<{
  hasMore: ZodBoolean;
  items: ZodArray<ZodObject<{
     barcodes: ZodArray<ZodString>;
     brand: ZodNullable<ZodString>;
     category: ZodNullable<ZodString>;
     color: ZodNullable<ZodString>;
     description: ZodDefault<ZodNullable<ZodString>>;
     id: ZodString;
     manufacturer: ZodDefault<ZodNullable<ZodString>>;
     mergedIntoId: ZodNullable<ZodString>;
     name: ZodString;
     packaging: ZodNullable<ZodObject<{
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
     }, $strip>>;
     scope: ZodEnum<{
        family: "family";
        system: "system";
        third_party_cache: "third_party_cache";
     }>;
     sizeCm: ZodNullable<ZodArray<ZodNumber>>;
     specs: ZodArray<ZodObject<{
        label: ZodString;
        value: ZodString;
     }, $strip>>;
     status: ZodEnum<{
        active: "active";
        deprecated: "deprecated";
        merged: "merged";
     }>;
     suggestedPlace: ZodNullable<ZodString>;
     suggestedStock: ZodNullable<ZodNumber>;
     tags: ZodArray<ZodString>;
     version: ZodNumber;
  }, $strip>>;
  nextCursor: ZodNullable<ZodString>;
  total: ZodOptional<ZodNumber>;
}, $strip>;
```

商品列表响应（游标分页）。
