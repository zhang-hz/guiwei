# Variable: ResolveResponse

```ts
const ResolveResponse: ZodObject<{
  barcode: ZodString;
  fallback: ZodNullable<ZodEnum<{
     manual: "manual";
  }>>;
  format: ZodEnum<{
     ean13: "ean13";
     ean8: "ean8";
     upca: "upca";
     upce: "upce";
  }>;
  message: ZodNullable<ZodString>;
  product: ZodNullable<ZodObject<{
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
  status: ZodEnum<{
     hit: "hit";
     miss: "miss";
     unavailable: "unavailable";
  }>;
}, $strip>;
```

条码解析响应（家庭商品 → 缓存 → 第三方 → miss；失败也返回 200 降级）。
