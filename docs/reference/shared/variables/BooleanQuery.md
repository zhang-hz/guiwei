# Variable: BooleanQuery

```ts
const BooleanQuery: ZodPipe<ZodUnion<readonly [ZodBoolean, ZodLiteral<"0">, ZodLiteral<"1">, ZodLiteral<"true">, ZodLiteral<"false">]>, ZodTransform<boolean, boolean | "0" | "1" | "true" | "false">>;
```

查询布尔参数：显式解析 `0/1/true/false`，其余值 422（ADR-153）。

## Remarks

用于查询串中的布尔筛选（`?trash=1`、`?inbox=1`），避免 `z.coerce.boolean()`
把字符串 `"0"` 解析为真值。前端/后端共用本 schema，布尔字面值（真实 JSON 布尔）也接受。
