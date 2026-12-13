# Variable: CellDTO

```ts
const CellDTO: ZodObject<{
  capacity: ZodObject<{
     capacityPoints: ZodNumber;
     displayOnly: ZodLiteral<true>;
     over: ZodNumber;
     usedPoints: ZodNumber;
  }, $strip>;
  containerCount: ZodNumber;
  h: ZodNumber;
  itemCount: ZodNumber;
  key: ZodString;
  kind: ZodEnum<{
     drawer: "drawer";
     hanging: "hanging";
     shelf: "shelf";
  }>;
  structureRevision: ZodNumber;
  w: ZodNumber;
  x: ZodNumber;
  y: ZodNumber;
}, $strip>;
```

格位 DTO（服务端物化结果与共享 `generateCells` 输出必须逐项一致）。
