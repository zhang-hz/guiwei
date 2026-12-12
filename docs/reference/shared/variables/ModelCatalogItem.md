# Variable: ModelCatalogItem

```ts
const ModelCatalogItem: ZodObject<{
  category: ZodNullable<ZodString>;
  coverUrl: ZodNullable<ZodString>;
  currentRevision: ZodObject<{
     contentDigest: ZodString;
     measurements: ZodRecord<ZodString, ZodUnknown>;
     previewUrls: ZodArray<ZodString>;
     runtimeProfile: ZodString;
  }, $strict>;
  description: ZodNullable<ZodString>;
  id: ZodUUID;
  name: ZodString;
  publishedAt: ZodISODateTime;
  scope: ZodEnum<{
     family: "family";
     system: "system";
  }>;
  tags: ZodArray<ZodString>;
  updatedAt: ZodISODateTime;
}, $strict>;
```

目录项：系统目录与家庭目录共用同一投影，唯一差异是查询过滤谓词。
