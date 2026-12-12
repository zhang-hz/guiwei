# Variable: StructureValidateRequest

```ts
const StructureValidateRequest: ZodObject<{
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
  version: ZodNumber;
}, $strict>;
```

结构校验请求（无副作用；validate 与 apply 共用同一校验与生成代码）。
