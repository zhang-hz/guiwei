# Function: decodeItemCursor()

```ts
function decodeItemCursor(cursor: string | undefined): 
  | {
  id: string;
  keys: string[];
}
  | null;
```

解析 cursor；非法返回 null。

## Parameters

### cursor

`string` \| `undefined`

## Returns

  \| \{
  `id`: `string`;
  `keys`: `string`[];
\}
  \| `null`
