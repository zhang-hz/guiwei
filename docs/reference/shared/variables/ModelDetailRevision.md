# Variable: ModelDetailRevision

```ts
const ModelDetailRevision: ZodObject<{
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
}, $strict>;
```

详情页当前 revision 投影。
