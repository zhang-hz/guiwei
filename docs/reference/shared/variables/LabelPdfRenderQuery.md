# Variable: LabelPdfRenderQuery

```ts
const LabelPdfRenderQuery: ZodObject<{
  locationPrint: ZodOptional<ZodEnum<{
     auto: "auto";
     full: "full";
     off: "off";
     relative: "relative";
  }>>;
  templateId: ZodOptional<ZodUUID>;
}, $strict>;
```

单件渲染查询：模板（PDF）。
