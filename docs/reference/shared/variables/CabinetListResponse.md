# Variable: CabinetListResponse

```ts
const CabinetListResponse: ZodObject<{
  items: ZodArray<ZodObject<{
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
           handle: ZodDefault<ZodEnum<...>>;
           openAngleDeg: ZodOptional<ZodNumber>;
           type: ZodEnum<{
              hinged: ...;
              none: ...;
              sliding: ...;
           }>;
        }, $strip>;
        generatorVersion: ZodNumber;
        material: ZodObject<{
           carcass: ZodEnum<{
              ash: ...;
              cream: ...;
              oak: ...;
              walnut: ...;
           }>;
           front: ZodEnum<{
              ash: ...;
              cream: ...;
              oak: ...;
              walnut: ...;
           }>;
           handle: ZodEnum<{
              metal: ...;
              none: ...;
              wood: ...;
           }>;
        }, $strip>;
        options: ZodDefault<ZodObject<{
           showBackPanel: ZodDefault<...>;
           skirtingCm: ZodDefault<...>;
        }, $strip>>;
        schema: ZodLiteral<"guiwei.cabinet/2">;
        sections: ZodArray<ZodObject<{
           id: ZodString;
           rows: ZodArray<...>;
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
  }, $strip>>;
}, $strip>;
```

柜体列表响应。
