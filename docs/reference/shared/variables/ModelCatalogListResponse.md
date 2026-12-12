# Variable: ModelCatalogListResponse

```ts
const ModelCatalogListResponse: ZodObject<{
  hasMore: ZodBoolean;
  items: ZodArray<ZodObject<{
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
  }, $strict>>;
  nextCursor: ZodNullable<ZodString>;
  total: ZodOptional<ZodNumber>;
}, $strip>;
```

目录响应（游标分页）。
