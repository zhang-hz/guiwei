# Variable: CabinetItemsResponse

```ts
const CabinetItemsResponse: ZodObject<{
  groups: ZodArray<ZodObject<{
     capacity: ZodObject<{
        capacityPoints: ZodNumber;
        displayOnly: ZodLiteral<true>;
        over: ZodNumber;
        usedPoints: ZodNumber;
     }, $strip>;
     cellKey: ZodString;
     cellLabel: ZodString;
     items: ZodArray<ZodObject<{
        categoryPath: ZodNullable<ZodString>;
        cellKey: ZodNullable<ZodString>;
        containerId: ZodNullable<ZodString>;
        deletedAt: ZodNullable<ZodISODateTime>;
        deletedBy: ZodNullable<ZodObject<{
           displayName: ...;
           id: ...;
        }, $strip>>;
        id: ZodString;
        inventory: ZodNullable<ZodObject<{
           effectiveThreshold: ...;
           itemId: ...;
           low: ...;
           lowThreshold: ...;
           remaining: ...;
           total: ...;
           unit: ...;
           updatedAt: ...;
           version: ...;
        }, $strip>>;
        isFavorite: ZodBoolean;
        model: ZodNullable<ZodObject<{
           currentRevisionDigest: ...;
           manifestUrl: ...;
           modelId: ...;
           modelName: ...;
           overrides: ...;
           resolvedStatus: ...;
           revisionDigest: ...;
           scope: ...;
           thumbUrl: ...;
           unavailableReason: ...;
        }, $strip>>;
        name: ZodString;
        photos: ZodArray<ZodObject<{
           fileId: ...;
           height: ...;
           id: ...;
           isPrimary: ...;
           sortOrder: ...;
           thumbUrl: ...;
           url: ...;
           width: ...;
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
     kind: ZodEnum<{
        drawer: "drawer";
        hanging: "hanging";
        shelf: "shelf";
     }>;
  }, $strip>>;
}, $strip>;
```

柜内物品分组响应。
