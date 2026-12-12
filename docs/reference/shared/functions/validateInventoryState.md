# Function: validateInventoryState()

```ts
function validateInventoryState(input: {
  inventory: InventoryLike;
  lots: readonly InventoryLot[];
  unitChain?:   | {
     base: string;
     inner: string;
     level: "outer" | "inner" | "base";
     outer: string;
     perInner: number;
     perOuter: number;
   }
     | null;
}): InventoryStateValidation;
```

校验库存不变量。

## Parameters

### input

库存记录、批次列表与可选计量链。

#### inventory

[`InventoryLike`](../interfaces/InventoryLike.md)

#### lots

readonly [`InventoryLot`](../interfaces/InventoryLot.md)[]

#### unitChain?

  \| \{
  `base`: `string`;
  `inner`: `string`;
  `level`: `"outer"` \| `"inner"` \| `"base"`;
  `outer`: `string`;
  `perInner`: `number`;
  `perOuter`: `number`;
\}
  \| `null`

## Returns

[`InventoryStateValidation`](../interfaces/InventoryStateValidation.md)

`ok` 与违规项；服务端在事务提交前调用，失败整体回滚。

## Remarks

校验项：`0 ≤ remaining ≤ total` 且均为整数；批次数量为正整数；
存在批次行时 `remaining = Σ lot.quantity`；`inventory.unit` 必须是计量链中的一层。
