# Function: usedUnitsOf()

```ts
function usedUnitsOf(input: CapacityInput): number;
```

计算目标已用件位。

## Parameters

### input

[`CapacityInput`](../interfaces/CapacityInput.md)

目标、目标内直接物品与直接子容器。

## Returns

`number`

已用件位（可能为小数，最多 1 位；与容量无关，不做截断）。

## Remarks

格位：Σ 直接物品占用 + Σ 顶层容器占位；容器：Σ 直接物品占用 + Σ 子容器占位。
