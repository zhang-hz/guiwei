# Variable: StockAction

```ts
const StockAction: ZodEnum<{
  adjust: "adjust";
  in: "in";
  out: "out";
}>;
```

库存流水动作；`stock_logs.action`。`amount` 带符号：out 为负、in 为正、adjust 为差值。
