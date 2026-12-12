# Variable: CabinetStructure

```ts
const CabinetStructure: ZodObject<{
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

柜体结构完整 schema（含比例之和、规模上限、id 唯一性与挂衣格位规则）。

端点引用：`POST /cabinets`、`GET /cabinets/:id`、`POST /cabinets/:id/structure/validate`、
`PUT /cabinets/:id/structure`、`GET /cabinets/:id/scene`。校验失败映射 422 `STRUCTURE_INVALID`
或 422 `STRUCTURE_TOO_LARGE`；id 问题映射 422 `STRUCTURE_ID_INVALID`。
