# Variable: CabinetStructureSection

```ts
const CabinetStructureSection: ZodObject<{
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
}, $strip>;
```

单分区 schema：稳定 id、宽度比例与行集合。
