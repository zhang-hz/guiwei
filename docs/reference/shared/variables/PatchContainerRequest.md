# Variable: PatchContainerRequest

```ts
const PatchContainerRequest: ZodObject<{
  capacityPoints: ZodOptional<ZodNullable<ZodNumber>>;
  color: ZodOptional<ZodNullable<ZodString>>;
  compartments: ZodOptional<ZodRecord<ZodString, ZodUnknown>>;
  kind: ZodOptional<ZodEnum<{
     basket: "basket";
     box: "box";
     divider: "divider";
     stack: "stack";
  }>>;
  name: ZodOptional<ZodString>;
  sortOrder: ZodOptional<ZodNumber>;
}, $strict>;
```

PATCH 收纳盒请求（`If-Match` 必填）。
