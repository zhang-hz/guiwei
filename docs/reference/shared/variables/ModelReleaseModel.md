# Variable: ModelReleaseModel

```ts
const ModelReleaseModel: ZodObject<{
  currentRevision: ZodObject<{
     assets: ZodArray<ZodObject<{
        digest: ZodString;
        mime: ZodString;
        ordinal: ZodNumber;
        role: ZodEnum<{
           cover: "cover";
           evidence: "evidence";
           ir: "ir";
           preview_back: "preview_back";
           preview_front: "preview_front";
           preview_hero: "preview_hero";
           preview_left: "preview_left";
           preview_right: "preview_right";
        }>;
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
}, $strict>;
```

发行物中的单个系统模型：公开元数据 + 当前 revision。
