# Variable: UnitChain

```ts
const UnitChain: ZodObject<{
  base: ZodString;
  inner: ZodString;
  level: ZodEnum<{
     base: "base";
     inner: "inner";
     outer: "outer";
  }>;
  outer: ZodString;
  perInner: ZodNumber;
  perOuter: ZodNumber;
}, $strip>;
```

计量链：外包装 → 内包装 → 最小单位；库存数量以链中的记账层计。

约束：`level` 必须是三层之一；换算只允许沿链按整数因子进行
（`outer→inner = perOuter`、`inner→base = perInner`、`outer→base = perOuter × perInner`）。
