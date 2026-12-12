# Variable: LocationsQuery

```ts
const LocationsQuery: ZodObject<{
  withContainers: ZodDefault<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
}, $strict>;
```

位置树查询参数。
