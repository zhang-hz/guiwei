# Variable: LabelPngRenderQuery

```ts
const LabelPngRenderQuery: ZodObject<{
  locationPrint: ZodOptional<ZodEnum<{
     auto: "auto";
     full: "full";
     off: "off";
     relative: "relative";
  }>>;
  scale: ZodPipe<ZodDefault<ZodUnion<readonly [ZodLiteral<"1">, ZodLiteral<"2">]>>, ZodTransform<number, "1" | "2">>;
  templateId: ZodOptional<ZodUUID>;
}, $strict>;
```

单件渲染查询：模板与缩放（PNG）。
