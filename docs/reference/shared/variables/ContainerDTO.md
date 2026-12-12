# Variable: ContainerDTO

```ts
const ContainerDTO: ZodObject<{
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
}, $strip>;
```

收纳盒 DTO（顶层容器或子容器；子容器不参与格位叠放）。
