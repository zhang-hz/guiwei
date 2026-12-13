# Function: decodeCatalogCursor()

```ts
function decodeCatalogCursor(cursor: string): 
  | {
  id: string;
  updatedAt: Date;
}
  | null;
```

解码模型库列表游标。

## Parameters

### cursor

`string`

游标字符串。

## Returns

  \| \{
  `id`: `string`;
  `updatedAt`: `Date`;
\}
  \| `null`

排序键与 id；非法返回 null（由路由映射 400 `INVALID_CURSOR`）。
