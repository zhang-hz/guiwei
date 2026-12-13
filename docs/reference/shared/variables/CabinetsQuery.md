# Variable: CabinetsQuery

```ts
const CabinetsQuery: ZodObject<{
  roomId: ZodOptional<ZodString>;
  trash: ZodOptional<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
}, $strict>;
```

柜体列表查询参数。
