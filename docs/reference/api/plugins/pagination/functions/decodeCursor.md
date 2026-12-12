# Function: decodeCursor()

```ts
function decodeCursor(cursor: string): CursorPosition;
```

解码游标。

## Parameters

### cursor

`string`

base64url 游标。

## Returns

[`CursorPosition`](../interfaces/CursorPosition.md)

游标位置。

## Throws

HttpError 结构非法时返回 400 `INVALID_CURSOR`。
