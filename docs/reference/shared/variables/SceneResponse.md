# Variable: SceneResponse

```ts
const SceneResponse: ZodObject<{
  cabinet: ZodObject<{
     dimsCm: ZodObject<{
        d: ZodNumber;
        h: ZodNumber;
        w: ZodNumber;
     }, $strip>;
     generatorVersion: ZodNumber;
     id: ZodString;
     name: ZodString;
     room: ZodObject<{
        id: ZodString;
        name: ZodString;
     }, $strip>;
     structure: ZodObject<{
        dimsCm: ZodObject<{
           d: ZodNumber;
           h: ZodNumber;
           w: ZodNumber;
        }, $strip>;
        doors: ZodObject<{
           count: ZodNumber;
           handle: ZodDefault<ZodEnum<{
              bar: ...;
              edge: ...;
              knob: ...;
              none: ...;
           }>>;
           openAngleDeg: ZodOptional<ZodNumber>;
           type: ZodEnum<{
              hinged: "hinged";
              none: "none";
              sliding: "sliding";
           }>;
        }, $strip>;
        generatorVersion: ZodNumber;
        material: ZodObject<{
           carcass: ZodEnum<{
              ash: "ash";
              cream: "cream";
              oak: "oak";
              walnut: "walnut";
           }>;
           front: ZodEnum<{
              ash: "ash";
              cream: "cream";
              oak: "oak";
              walnut: "walnut";
           }>;
           handle: ZodEnum<{
              metal: "metal";
              none: "none";
              wood: "wood";
           }>;
        }, $strip>;
        options: ZodDefault<ZodObject<{
           showBackPanel: ZodDefault<ZodBoolean>;
           skirtingCm: ZodDefault<ZodNumber>;
        }, $strip>>;
        schema: ZodLiteral<"guiwei.cabinet/2">;
        sections: ZodArray<ZodObject<{
           id: ZodString;
           rows: ZodArray<ZodObject<..., ...>>;
           widthRatio: ZodNumber;
        }, $strip>>;
        template: ZodEnum<{
           bookshelf: "bookshelf";
           custom: "custom";
           drawer_unit: "drawer_unit";
           shoe_rack: "shoe_rack";
           wall_cabinet: "wall_cabinet";
           wardrobe: "wardrobe";
        }>;
     }, $strip>;
     structureRevision: ZodNumber;
     template: ZodEnum<{
        bookshelf: "bookshelf";
        custom: "custom";
        drawer_unit: "drawer_unit";
        shoe_rack: "shoe_rack";
        wall_cabinet: "wall_cabinet";
        wardrobe: "wardrobe";
     }>;
     version: ZodNumber;
  }, $strip>;
  cells: ZodArray<ZodObject<{
     capacity: ZodObject<{
        capacityPoints: ZodNumber;
        displayOnly: ZodLiteral<true>;
        over: ZodNumber;
        usedPoints: ZodNumber;
     }, $strip>;
     containerCount: ZodNumber;
     h: ZodNumber;
     itemCount: ZodNumber;
     key: ZodString;
     kind: ZodEnum<{
        drawer: "drawer";
        hanging: "hanging";
        shelf: "shelf";
     }>;
     structureRevision: ZodNumber;
     w: ZodNumber;
     x: ZodNumber;
     y: ZodNumber;
  }, $strip>>;
  containers: ZodArray<ZodObject<{
     cabinetId: ZodString;
     cabinetName: ZodOptional<ZodString>;
     capacity: ZodNullable<ZodObject<{
        capacityPoints: ZodNumber;
        displayOnly: ZodLiteral<true>;
        over: ZodNumber;
        usedPoints: ZodNumber;
     }, $strip>>;
     cellKey: ZodNullable<ZodString>;
     cellLabel: ZodOptional<ZodNullable<ZodString>>;
     childCount: ZodNumber;
     color: ZodNullable<ZodString>;
     compartments: ZodRecord<ZodString, ZodUnknown>;
     deletedAt: ZodNullable<ZodISODateTime>;
     depth: ZodUnion<readonly [ZodLiteral<0>, ZodLiteral<1>]>;
     id: ZodString;
     itemCount: ZodNumber;
     kind: ZodEnum<{
        basket: "basket";
        box: "box";
        divider: "divider";
        stack: "stack";
     }>;
     name: ZodString;
     parentContainerId: ZodNullable<ZodString>;
     placement: ZodObject<{
        column: ZodNumber;
        layer: ZodNumber;
        units: ZodNumber;
     }, $strip>;
     version: ZodNumber;
  }, $strip>>;
  counts: ZodObject<{
     cells: ZodNumber;
     containers: ZodNumber;
     inboxContainers: ZodNumber;
     inboxItems: ZodNumber;
     items: ZodNumber;
  }, $strip>;
  generatedAt: ZodISODateTime;
  items: ZodArray<ZodObject<{
     cellKey: ZodNullable<ZodString>;
     containerId: ZodNullable<ZodString>;
     id: ZodString;
     model: ZodObject<{
        manifestUrl: ZodNullable<ZodString>;
        modelId: ZodNullable<ZodString>;
        resolvedStatus: ZodNullable<ZodEnum<{
           exact: "exact";
           unavailable: "unavailable";
        }>>;
        revisionDigest: ZodNullable<ZodString>;
        thumbUrl: ZodNullable<ZodString>;
     }, $strip>;
     name: ZodString;
     photos: ZodArray<ZodObject<{
        isPrimary: ZodBoolean;
        photoId: ZodString;
        thumbUrl: ZodString;
     }, $strip>>;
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
  }, $strip>>;
}, $strip>;
```

完整场景响应（`GET /cabinets/:id/scene?detail=full`，ETag = 内容哈希）。
