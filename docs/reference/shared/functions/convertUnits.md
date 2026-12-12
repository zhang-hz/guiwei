# Function: convertUnits()

```ts
function convertUnits(input: {
  chain: {
     base: string;
     inner: string;
     level: "outer" | "inner" | "base";
     outer: string;
     perInner: number;
     perOuter: number;
  };
  from: "outer" | "inner" | "base";
  quantity: number;
  to: "outer" | "inner" | "base";
}): UnitConversion;
```

沿计量链做整数换算。

## Parameters

### input

计量链、数量与源/目标层。

#### chain

\{
  `base`: `string`;
  `inner`: `string`;
  `level`: `"outer"` \| `"inner"` \| `"base"`;
  `outer`: `string`;
  `perInner`: `number`;
  `perOuter`: `number`;
\}

#### chain.base

`string` = `...`

最小单位名称（如「抽」）。

#### chain.inner

`string` = `...`

内包装名称（如「包」）。

#### chain.level

`"outer"` \| `"inner"` \| `"base"` = `...`

记账层；`inventory.unit` 必须是该层的名称。

#### chain.outer

`string` = `...`

外包装名称（如「箱」）。

#### chain.perInner

`number` = `...`

1 内包装 = N 最小单位，正整数。

#### chain.perOuter

`number` = `...`

1 外包装 = N 内包装，正整数。

#### from

`"outer"` \| `"inner"` \| `"base"`

#### quantity

`number`

#### to

`"outer"` \| `"inner"` \| `"base"`

## Returns

[`UnitConversion`](../type-aliases/UnitConversion.md)

换算后的整数数量；计量链非法或结果非整数时返回 `UNIT_CHAIN_INVALID`，不静默四舍五入。
