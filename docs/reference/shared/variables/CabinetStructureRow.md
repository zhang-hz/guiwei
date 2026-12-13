# Variable: CabinetStructureRow

```ts
const CabinetStructureRow: ZodObject<{
  capacity: ZodOptional<ZodNumber>;
  heightRatio: ZodNumber;
  id: ZodString;
  kind: ZodEnum<{
     drawer: "drawer";
     hanging: "hanging";
     shelf: "shelf";
  }>;
  slots: ZodNumber;
}, $strip>;
```

单行 schema：稳定 id、高度比例、格位类型、格数与可选容量覆盖。
