# Variable: LINE\_HEIGHT\_DOTS

```ts
const LINE_HEIGHT_DOTS: Readonly<{
  5: 18;
  "5.5": 19;
  6: 21;
  "6.5": 23;
  7: 24;
  "7.5": 26;
  8: 28;
  "8.5": 30;
  9: 32;
}>;
```

行高表（dots）：字号 pt → 行高。

## Remarks

设计 §8.2 给出 round(1.25×pt×203/72) 公式，同时冻结 name 7pt→24 的 golden
坐标（公式会得 25）；因此 7pt 采用冻结值 24，其余 0.5pt 档按公式四舍五入。
