# Variable: ContainerResponse

```ts
const ContainerResponse: ZodObject<{
  container: ZodObject<{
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
}, $strip>;
```

单个容器响应。
