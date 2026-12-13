# Function: buildCursorPage()

```ts
function buildCursorPage<T>(
   rows: readonly T[], 
   limit: number, 
   cursorOf: (row: T) => CursorPosition, 
   total?: number
): CursorPage<T>;
```

由「多取一条」的行集构造分页响应。

## Type Parameters

### T

`T`

行类型。

## Parameters

### rows

readonly `T`[]

查询结果（应多取 1 条用于判断 hasMore）。

### limit

`number`

每页条数。

### cursorOf

(`row`: `T`) => [`CursorPosition`](../interfaces/CursorPosition.md)

由最后一条计算下一页游标。

### total?

`number`

可选总数（仅特定列表）。

## Returns

[`CursorPage`](../interfaces/CursorPage.md)\<`T`\>

分页响应。
