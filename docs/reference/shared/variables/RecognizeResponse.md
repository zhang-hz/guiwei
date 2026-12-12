# Variable: RecognizeResponse

```ts
const RecognizeResponse: ZodObject<{
  draft: ZodNullable<ZodObject<{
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
  }, $strip>>;
  fallback: ZodNullable<ZodEnum<{
     manual: "manual";
  }>>;
  mode: ZodEnum<{
     degraded: "degraded";
     disabled: "disabled";
     draft: "draft";
  }>;
  usedAI: ZodBoolean;
}, $strip>;
```

拍照识别响应（运行时 200 必须 `usedAI=true` 且 `draft` 非空；关闭/失败返回 Problem+JSON）。
