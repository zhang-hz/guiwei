# Variable: StructureApplyRequest

```ts
const StructureApplyRequest: ZodObject<{
  structure: ZodObject<{
     dimsCm: ZodObject<{
        d: ZodNumber;
        h: ZodNumber;
        w: ZodNumber;
     }, $strip>;
     doors: ZodObject<{
        count: ZodNumber;
        handle: ZodDefault<ZodEnum<{
           bar: "bar";
           edge: "edge";
           knob: "knob";
           none: "none";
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
        rows: ZodArray<ZodObject<{
           capacity: ZodOptional<...>;
           heightRatio: ZodNumber;
           id: ZodString;
           kind: ZodEnum<...>;
           slots: ZodNumber;
        }, $strip>>;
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
}, $strict>;
```

结构应用请求（`If-Match` + `Idempotency-Key` 必填；重放返回首次结果）。
