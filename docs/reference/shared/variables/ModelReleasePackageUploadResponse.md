# Variable: ModelReleasePackageUploadResponse

```ts
const ModelReleasePackageUploadResponse: ZodObject<{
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
  manifestDigest: ZodString;
  stagedAssets: ZodNumber;
}, $strict>;
```

发行物整包上传响应：服务端解包校验并暂存全部资产后返回清单（不写模型/目录）。
