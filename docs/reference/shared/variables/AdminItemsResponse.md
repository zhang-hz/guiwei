# Variable: AdminItemsResponse

```ts
const AdminItemsResponse: ZodObject<{
  hasMore: ZodBoolean;
  items: ZodArray<ZodObject<{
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
           params: ZodOptional<...>;
           primaryColor: ZodOptional<...>;
           rotationY: ZodOptional<...>;
           scale: ZodOptional<...>;
        }, $strip>;
        resolvedStatus: ZodEnum<{
           exact: "exact";
           unavailable: "unavailable";
        }>;
        revisionDigest: ZodNullable<ZodString>;
        scope: ZodNullable<ZodEnum<{
           family: ...;
           system: ...;
        }>>;
        thumbUrl: ZodNullable<ZodString>;
        unavailableReason: ZodNullable<ZodEnum<{
           asset_missing: ...;
           legacy_revision_unresolved: ...;
           model_hidden: ...;
           model_missing: ...;
           revision_missing: ...;
           runtime_profile_mismatch: ...;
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
  }, $strip>>;
  nextCursor: ZodNullable<ZodString>;
  total: ZodOptional<ZodNumber>;
}, $strip>;
```

管理台物品表格响应（含 `total` 仅用于展示）。
