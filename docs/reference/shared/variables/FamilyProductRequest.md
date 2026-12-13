# Variable: FamilyProductRequest

```ts
const FamilyProductRequest: ZodObject<{
  barcode: ZodOptional<ZodNullable<ZodString>>;
  brand: ZodOptional<ZodNullable<ZodString>>;
  category: ZodOptional<ZodNullable<ZodString>>;
  color: ZodOptional<ZodNullable<ZodString>>;
  description: ZodOptional<ZodNullable<ZodString>>;
  manufacturer: ZodOptional<ZodNullable<ZodString>>;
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
  sizeCm: ZodOptional<ZodNullable<ZodArray<ZodNumber>>>;
  specs: ZodDefault<ZodArray<ZodObject<{
     label: ZodString;
     value: ZodString;
  }, $strip>>>;
  suggestedPlace: ZodOptional<ZodNullable<ZodString>>;
  suggestedStock: ZodOptional<ZodNullable<ZodNumber>>;
  tags: ZodDefault<ZodArray<ZodString>>;
}, $strict>;
```

家庭商品创建/写入请求（编辑权限；目录不携带库存/价格）。
