# Function: buildCellKey()

```ts
function buildCellKey(
   cabinetId: string, 
   sectionId: string, 
   rowId: string, 
   slotIndex: number
): string;
```

生成格位 key。

## Parameters

### cabinetId

`string`

柜体 UUID。

### sectionId

`string`

分区稳定 id（`^[a-z0-9_-]{1,16}$`）。

### rowId

`string`

行稳定 id（`^[a-z0-9_-]{1,16}$`）。

### slotIndex

`number`

行内格位序号（非负整数）。

## Returns

`string`

全局唯一 cellKey。
