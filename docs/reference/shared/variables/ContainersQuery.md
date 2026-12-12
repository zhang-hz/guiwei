# Variable: ContainersQuery

```ts
const ContainersQuery: ZodObject<{
  cabinetId: ZodOptional<ZodString>;
  inbox: ZodOptional<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
  trash: ZodOptional<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
}, $strict>;
```

容器列表查询参数（`inbox` 与 `trash` 互斥；`trash=1` 需管理角色）。
