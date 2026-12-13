# Variable: CabinetStructureShape

```ts
const CabinetStructureShape: ZodObject<{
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
        capacity: ZodOptional<ZodNumber>;
        heightRatio: ZodNumber;
        id: ZodString;
        kind: ZodEnum<{
           drawer: "drawer";
           hanging: "hanging";
           shelf: "shelf";
        }>;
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
```

柜体结构的基础对象 schema（未附加比例/规模等语义 refine）。

## Remarks

域 DTO 需要复用字段（如只取 `template`）时使用本对象的 `.shape`；
需要完整合法性的场景使用 [CabinetStructure](CabinetStructure.md)。
