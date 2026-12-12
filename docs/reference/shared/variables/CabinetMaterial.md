# Variable: CabinetMaterial

```ts
const CabinetMaterial: ZodObject<{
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
```

材质 schema：柜体/门板饰面与把手材质；只影响渲染，不影响尺寸计算。
