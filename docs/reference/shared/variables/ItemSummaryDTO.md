# Variable: ItemSummaryDTO

```ts
const ItemSummaryDTO: ZodObject<{
  categoryPath: ZodNullable<ZodString>;
  cellKey: ZodNullable<ZodString>;
  containerId: ZodNullable<ZodString>;
  deletedAt: ZodNullable<ZodISODateTime>;
  deletedBy: ZodNullable<ZodObject<{
     displayName: ZodString;
     id: ZodString;
  }, $strip>>;
  id: ZodString;
  inventory: ZodNullable<ZodObject<{
     effectiveThreshold: ZodNumber;
     itemId: ZodString;
     low: ZodBoolean;
     lowThreshold: ZodNullable<ZodNumber>;
     remaining: ZodNumber;
     total: ZodNumber;
     unit: ZodString;
     updatedAt: ZodISODateTime;
     version: ZodNumber;
  }, $strip>>;
  isFavorite: ZodBoolean;
  model: ZodNullable<ZodObject<{
     currentRevisionDigest: ZodNullable<ZodString>;
     manifestUrl: ZodNullable<ZodString>;
     modelId: ZodString;
     modelName: ZodNullable<ZodString>;
     overrides: ZodObject<{
        params: ZodOptional<ZodRecord<ZodString, ZodUnion<readonly [..., ..., ...]>>>;
        primaryColor: ZodOptional<ZodString>;
        rotationY: ZodOptional<ZodNumber>;
        scale: ZodOptional<ZodNumber>;
     }, $strip>;
     resolvedStatus: ZodEnum<{
        exact: "exact";
        unavailable: "unavailable";
     }>;
     revisionDigest: ZodNullable<ZodString>;
     scope: ZodNullable<ZodEnum<{
        family: "family";
        system: "system";
     }>>;
     thumbUrl: ZodNullable<ZodString>;
     unavailableReason: ZodNullable<ZodEnum<{
        asset_missing: "asset_missing";
        legacy_revision_unresolved: "legacy_revision_unresolved";
        model_hidden: "model_hidden";
        model_missing: "model_missing";
        revision_missing: "revision_missing";
        runtime_profile_mismatch: "runtime_profile_mismatch";
     }>>;
  }, $strip>>;
  name: ZodString;
  photos: ZodArray<ZodObject<{
     fileId: ZodString;
     height: ZodNullable<ZodNumber>;
     id: ZodString;
     isPrimary: ZodBoolean;
     sortOrder: ZodNumber;
     thumbUrl: ZodString;
     url: ZodString;
     width: ZodNullable<ZodNumber>;
  }, $strip>>;
  purgeAt: ZodNullable<ZodISODateTime>;
  quantity: ZodNumber;
  status: ZodEnum<{
     discarded: "discarded";
     donated: "donated";
     lent: "lent";
     lost: "lost";
     stored: "stored";
     wishlist: "wishlist";
  }>;
  unit: ZodString;
  updatedAt: ZodISODateTime;
  version: ZodNumber;
}, $strip>;
```

物品摘要 DTO（列表/卡片消费；不含描述、历史与部分长字段）。
