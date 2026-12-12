# Variable: CabinetRestoreResponse

```ts
const CabinetRestoreResponse: ZodObject<{
  cabinet: ZodObject<{
     coverFileId: ZodNullable<ZodString>;
     createdAt: ZodISODateTime;
     deletedAt: ZodNullable<ZodISODateTime>;
     generatorVersion: ZodNumber;
     id: ZodString;
     name: ZodString;
     note: ZodNullable<ZodString>;
     roomId: ZodString;
     sortOrder: ZodNumber;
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
     updatedAt: ZodISODateTime;
     version: ZodNumber;
  }, $strip>;
  itemsToReposition: ZodNumber;
}, $strip>;
```

恢复柜体响应：恢复柜体与格位，但不自动重放物品位置。
