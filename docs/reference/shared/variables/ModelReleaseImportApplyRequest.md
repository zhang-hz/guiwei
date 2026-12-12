# Variable: ModelReleaseImportApplyRequest

```ts
const ModelReleaseImportApplyRequest: ZodObject<{
  manifest: ZodObject<{
     assets: ZodArray<ZodObject<{
        digest: ZodString;
        mime: ZodString;
        sizeBytes: ZodNumber;
     }, $strict>>;
     exportedAt: ZodISODateTime;
     formatVersion: ZodLiteral<1>;
     manifestDigest: ZodString;
     models: ZodArray<ZodObject<{
        currentRevision: ZodObject<{
           assets: ZodArray<ZodObject<..., ...>>;
           contentDigest: ZodString;
           evaluation: ZodRecord<ZodString, ZodUnknown>;
           irAssetDigest: ZodString;
           measurements: ZodRecord<ZodString, ZodUnknown>;
           runtimeProfile: ZodString;
           versionVector: ZodRecord<ZodString, ZodUnknown>;
        }, $strict>;
        id: ZodUUID;
        metadata: ZodObject<{
           category: ZodNullable<ZodString>;
           coverAssetDigest: ZodNullable<ZodString>;
           description: ZodNullable<ZodString>;
           name: ZodString;
           tags: ZodArray<ZodString>;
        }, $strict>;
        publishedAt: ZodISODateTime;
     }, $strict>>;
     runtimeProfile: ZodString;
  }, $strict>;
  planDigest: ZodString;
}, $strict>;
```

发行物导入 apply 请求：必须携带预演返回的计划摘要。
