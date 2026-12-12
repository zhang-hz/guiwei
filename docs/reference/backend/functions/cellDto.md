# Function: cellDto()

```ts
function cellDto(row: Pick<CellRow, 
  | "cell_key"
  | "kind"
  | "x"
  | "y"
  | "w"
  | "h"
  | "capacity_points"
  | "structure_revision">, counts: {
  containerCount: number;
  itemCount: number;
  usedPoints: number;
}): Record<string, unknown>;
```

格位行 → DTO（容量为展示值，`displayOnly=true`）。

## Parameters

### row

`Pick`\<`CellRow`, 
  \| `"cell_key"`
  \| `"kind"`
  \| `"x"`
  \| `"y"`
  \| `"w"`
  \| `"h"`
  \| `"capacity_points"`
  \| `"structure_revision"`\>

### counts

#### containerCount

`number`

#### itemCount

`number`

#### usedPoints

`number`

## Returns

`Record`\<`string`, `unknown`\>
