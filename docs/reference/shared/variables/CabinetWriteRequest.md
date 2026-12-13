# Variable: CabinetWriteRequest

```ts
const CabinetWriteRequest: ZodObject<{
  coverFileId: ZodOptional<ZodNullable<ZodString>>;
  name: ZodString;
  note: ZodOptional<ZodNullable<ZodString>>;
  roomId: ZodString;
  sortOrder: ZodOptional<ZodNumber>;
  structure: ZodOptional<ZodObject<{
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
           capacity: ...;
           heightRatio: ...;
           id: ...;
           kind: ...;
           slots: ...;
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
  }, $strip>>;
  template: ZodEnum<{
     bookshelf: "bookshelf";
     custom: "custom";
     drawer_unit: "drawer_unit";
     shoe_rack: "shoe_rack";
     wall_cabinet: "wall_cabinet";
     wardrobe: "wardrobe";
  }>;
}, $strict>;
```

创建柜体请求；`structure` 缺省时按模板生成默认结构。
