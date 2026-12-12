# Variable: ModelCatalogRevision

```ts
const ModelCatalogRevision: ZodObject<{
  contentDigest: ZodString;
  measurements: ZodRecord<ZodString, ZodUnknown>;
  previewUrls: ZodArray<ZodString>;
  runtimeProfile: ZodString;
}, $strict>;
```

目录项当前 revision 投影。
