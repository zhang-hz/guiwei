# Variable: CompleteItemResponse

```ts
const CompleteItemResponse: ZodObject<{
  mode: ZodEnum<{
     degraded: "degraded";
     disabled: "disabled";
     draft: "draft";
  }>;
  suggestions: ZodArray<ZodObject<{
     confidence: ZodNumber;
     field: ZodString;
     source: ZodEnum<{
        ai: "ai";
        catalog: "catalog";
        rules: "rules";
     }>;
     value: ZodUnknown;
  }, $strip>>;
}, $strip>;
```

AI 补全响应（每条建议带来源与置信度）。
