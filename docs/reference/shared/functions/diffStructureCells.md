# Function: diffStructureCells()

```ts
function diffStructureCells(oldCells: readonly StructureCellRef[], newCells: readonly StructureCellRef[]): StructureCellDiff;
```

计算旧/新结构之间的格位差集。

## Parameters

### oldCells

readonly [`StructureCellRef`](../interfaces/StructureCellRef.md)[]

旧结构生成的格位（或当前物化格位）。

### newCells

readonly [`StructureCellRef`](../interfaces/StructureCellRef.md)[]

新结构生成的格位。

## Returns

[`StructureCellDiff`](../interfaces/StructureCellDiff.md)

保留/新增/移除的格位 key 集合，均按字典序升序排列。

## Remarks

不变量：`len(kept) + len(removed) === len(oldCells)`、
`len(kept) + len(added) === len(newCells)`；被移除格位上的物品进入待归位，
因此迁移前后物品总数守恒由服务端事务断言。a→b→a 往返后仍存在的 key 会再次出现在 `kept`。
