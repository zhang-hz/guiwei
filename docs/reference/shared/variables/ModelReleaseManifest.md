# Variable: ModelReleaseManifest

```ts
const ModelReleaseManifest: ZodObject<{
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
        assets: ZodArray<ZodObject<{
           digest: ZodString;
           mime: ZodString;
           ordinal: ZodNumber;
           role: ZodEnum<...>;
           sizeBytes: ZodNumber;
        }, $strict>>;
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
```

发行物文档：导出环境全部已发布系统模型当前集的不可变 JSON。

字段顺序不是语义；`manifestDigest = sha256(canonical({formatVersion, runtimeProfile, models,
assets}))`，不覆盖 `exportedAt` 与自身。
