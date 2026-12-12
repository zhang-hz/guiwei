# Variable: RecognizedDraft

```ts
const RecognizedDraft: ZodObject<{
  category: ZodNullable<ZodString>;
  color: ZodNullable<ZodString>;
  confidence: ZodNumber;
  locationSuggestion: ZodNullable<ZodObject<{
     cabinetId: ZodNullable<ZodString>;
     roomId: ZodNullable<ZodString>;
  }, $strip>>;
  modelSuggestion: ZodNullable<ZodObject<{
     modelId: ZodString;
     revision: ZodNumber;
  }, $strip>>;
  name: ZodNullable<ZodString>;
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
  sizeCm: ZodNullable<ZodArray<ZodNumber>>;
  specs: ZodDefault<ZodArray<ZodObject<{
     label: ZodString;
     value: ZodString;
  }, $strip>>>;
  tags: ZodDefault<ZodArray<ZodString>>;
  warnings: ZodDefault<ZodArray<ZodString>>;
}, $strip>;
```

AI 识别草稿（照片 → 规格预填；仅建议，用户确认后走普通写接口）。
