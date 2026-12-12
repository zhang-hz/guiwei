# Variable: CellDetailResponse

```ts
const CellDetailResponse: ZodObject<{
  cell: ZodObject<{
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
  containers: ZodArray<ZodObject<{
     cabinetId: ZodString;
     cabinetName: ZodOptional<ZodString>;
     capacity: ZodNullable<ZodObject<{
        capacityPoints: ZodNumber;
        displayOnly: ZodLiteral<true>;
        over: ZodNumber;
        usedPoints: ZodNumber;
     }, $strip>>;
     cellKey: ZodNullable<ZodString>;
     cellLabel: ZodOptional<ZodNullable<ZodString>>;
     childCount: ZodNumber;
     color: ZodNullable<ZodString>;
     compartments: ZodRecord<ZodString, ZodUnknown>;
     deletedAt: ZodNullable<ZodISODateTime>;
     depth: ZodUnion<readonly [ZodLiteral<0>, ZodLiteral<1>]>;
     id: ZodString;
     itemCount: ZodNumber;
     kind: ZodEnum<{
        basket: "basket";
        box: "box";
        divider: "divider";
        stack: "stack";
     }>;
     name: ZodString;
     parentContainerId: ZodNullable<ZodString>;
     placement: ZodObject<{
        column: ZodNumber;
        layer: ZodNumber;
        units: ZodNumber;
     }, $strip>;
     version: ZodNumber;
  }, $strip>>;
}, $strip>;
```

格位详情响应（格位 + 该格位顶层容器）。
