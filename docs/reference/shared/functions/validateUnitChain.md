# Function: validateUnitChain()

```ts
function validateUnitChain(chain: {
  base: string;
  inner: string;
  level: "outer" | "inner" | "base";
  outer: string;
  perInner: number;
  perOuter: number;
}): UnitChainValidation;
```

校验计量链结构。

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

## Returns

[`UnitChainValidation`](../interfaces/UnitChainValidation.md)

`ok` 与字段级错误：三层名称非空、换算因子为正整数、`level` 合法。
