# Variable: BatchRenderRequest

```ts
const BatchRenderRequest: ZodObject<{
  codeIds: ZodArray<ZodUUID>;
  dryRun: ZodDefault<ZodBoolean>;
  locationPrint: ZodOptional<ZodEnum<{
     auto: "auto";
     full: "full";
     off: "off";
     relative: "relative";
  }>>;
  templateId: ZodOptional<ZodUUID>;
}, $strict>;
```

批量渲染/预检请求：`dryRun=true` 返回 JSON 预检；否则返回多页 PDF。
