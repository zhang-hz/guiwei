# Variable: ModelRevisionAsset

```ts
const ModelRevisionAsset: ZodObject<{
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
}, $strict>;
```

revision 资产清单项。

约束：`role` 为四视图/cover/evidence/ir 之一；同一 revision 内 `digest` 可重复（不同角色复用同一
字节），`ir` 项必须与 `irAssetDigest` 一致；`sizeBytes` 与媒体元数据一致，否则登记失败。
