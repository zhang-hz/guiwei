# Variable: PreviewConfirmModelResponse

```ts
const PreviewConfirmModelResponse: ZodObject<{
  boundItemId: ZodNullable<ZodUUID>;
  contentDigest: ZodString;
  model: ZodObject<{
     category: ZodNullable<ZodString>;
     coverUrl: ZodNullable<ZodString>;
     createdAt: ZodISODateTime;
     currentRevision: ZodNullable<ZodObject<{
        contentDigest: ZodString;
        measurements: ZodRecord<ZodString, ZodUnknown>;
        previews: ZodArray<ZodObject<{
           assetDigest: ZodString;
           contentUrl: ZodString;
           view: ZodEnum<...>;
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
}, $strict>;
```

家庭预览确认响应：更新后的模型详情与绑定摘要。
