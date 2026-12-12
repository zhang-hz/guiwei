# Function: unitFactor()

```ts
function unitFactor(chain: {
  base: string;
  inner: string;
  level: "outer" | "inner" | "base";
  outer: string;
  perInner: number;
  perOuter: number;
}, level: "outer" | "inner" | "base"): number;
```

计算某计量层折算到最小单位的因子。

## Parameters

### chain

计量链。

#### base

`string` = `...`

最小单位名称（如「抽」）。

#### inner

`string` = `...`

内包装名称（如「包」）。

#### level

`"outer"` \| `"inner"` \| `"base"` = `...`

记账层；`inventory.unit` 必须是该层的名称。

#### outer

`string` = `...`

外包装名称（如「箱」）。

#### perInner

`number` = `...`

1 内包装 = N 最小单位，正整数。

#### perOuter

`number` = `...`

1 外包装 = N 内包装，正整数。

### level

`"outer"` \| `"inner"` \| `"base"`

计量层（`outer` / `inner` / `base`）。

## Returns

`number`

折算到 `base` 的整数因子；`outer → perOuter × perInner`、`inner → perInner`、`base → 1`。
