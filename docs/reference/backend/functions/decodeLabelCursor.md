# Function: decodeLabelCursor()

```ts
function decodeLabelCursor(cursor: string | undefined): LabelCursor | null;
```

解码游标。

## Parameters

### cursor

`string` \| `undefined`

请求参数中的游标；undefined 表示第一页。

## Returns

`LabelCursor` \| `null`

游标；第一页返回 null。

## Throws

[LabelDomainError](../classes/LabelDomainError.md) 400 `INVALID_CURSOR`：非 base64url / 结构不符 / 时间非法。
