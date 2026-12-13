# Variable: ModelRevisionManifest

```ts
const ModelRevisionManifest: ZodObject<{
  contentDigest: ZodString;
  evidence: ZodObject<{
     assetDigests: ZodArray<ZodString>;
     evaluation: ZodRecord<ZodString, ZodUnknown>;
  }, $strict>;
  ir: ZodObject<{
     assetDigest: ZodString;
     contentUrl: ZodString;
     mime: ZodString;
     sizeBytes: ZodNumber;
  }, $strict>;
  measurements: ZodRecord<ZodString, ZodUnknown>;
  modelId: ZodUUID;
  previews: ZodArray<ZodObject<{
     assetDigest: ZodString;
     contentUrl: ZodString;
     view: ZodEnum<{
        back: "back";
        front: "front";
        hero: "hero";
        left: "left";
        right: "right";
     }>;
  }, $strict>>;
  published: ZodBoolean;
  review: ZodOptional<ZodObject<{
     note: ZodNullable<ZodString>;
     reviewedAt: ZodNullable<ZodISODateTime>;
     reviewedBy: ZodNullable<ZodUUID>;
     status: ZodEnum<{
        approved: "approved";
        pending: "pending";
        rejected: "rejected";
     }>;
  }, $strict>>;
  runtimeProfile: ZodString;
  versionVector: ZodRecord<ZodString, ZodUnknown>;
}, $strict>;
```

revision manifest：精确内容身份与资产清单，不含 Source 与工作内容。
