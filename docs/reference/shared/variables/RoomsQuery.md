# Variable: RoomsQuery

```ts
const RoomsQuery: ZodObject<{
  trash: ZodDefault<ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>>;
}, $strict>;
```

房间查询参数；`trash=0` 只返回未删除房间（房间不支持回收站）。
