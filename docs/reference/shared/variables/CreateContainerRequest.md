# Variable: CreateContainerRequest

```ts
const CreateContainerRequest: ZodObject<{
  capacityPoints: ZodOptional<ZodNumber>;
  color: ZodOptional<ZodNullable<ZodString>>;
  compartments: ZodOptional<ZodRecord<ZodString, ZodUnknown>>;
  kind: ZodEnum<{
     basket: "basket";
     box: "box";
     divider: "divider";
     stack: "stack";
  }>;
  name: ZodString;
  parentContainerId: ZodOptional<ZodNullable<ZodString>>;
  placement: ZodOptional<ZodObject<{
     column: ZodNumber;
     layer: ZodNumber;
     units: ZodNumber;
  }, $strip>>;
}, $strict>;
```

创建收纳盒请求（幂等键必填；可指定父容器形成一层嵌套）。
