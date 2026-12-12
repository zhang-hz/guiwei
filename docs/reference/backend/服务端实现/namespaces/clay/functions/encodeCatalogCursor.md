# Function: encodeCatalogCursor()

```ts
function encodeCatalogCursor(position: {
  id: string;
  updatedAt: Date;
}): string;
```

编码模型库列表游标（排序键 + id，base64url）。

## Parameters

### position

排序键与 id。

#### id

`string`

#### updatedAt

`Date`

## Returns

`string`

游标字符串。
