# Variable: ModelReleaseRevision

```ts
const ModelReleaseRevision: ZodObject<{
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
```

发行物中的当前 revision：只含内容身份、资产清单、版本向量、测量与评价摘要。

不包含 Source/草稿/非当前 revision/审核记录；目标环境把 `contentDigest` 视为导出环境签发的
不可变身份，不重算包含 Source 的内容摘要。
