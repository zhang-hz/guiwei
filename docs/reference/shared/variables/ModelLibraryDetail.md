# Variable: ModelLibraryDetail

```ts
const ModelLibraryDetail: ZodObject<{
  category: ZodNullable<ZodString>;
  coverUrl: ZodNullable<ZodString>;
  createdAt: ZodISODateTime;
  currentRevision: ZodNullable<ZodObject<{
     contentDigest: ZodString;
     measurements: ZodRecord<ZodString, ZodUnknown>;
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
     publishedAt: ZodISODateTime;
     runtimeProfile: ZodString;
  }, $strict>>;
  description: ZodNullable<ZodString>;
  id: ZodUUID;
  manageable: ZodBoolean;
  name: ZodString;
  scope: ZodEnum<{
     family: "family";
     system: "system";
  }>;
  tags: ZodArray<ZodString>;
  updatedAt: ZodISODateTime;
  version: ZodNumber;
  workbenchSummary: ZodOptional<ZodObject<{
     activeRunCount: ZodNumber;
     activeTargetCount: ZodNumber;
     pendingReviewCount: ZodNumber;
     revisionCount: ZodNumber;
  }, $strict>>;
}, $strict>;
```

模型详情：公开元数据 + 当前 revision + 是否可管理。
