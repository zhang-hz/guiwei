# Function: parseCursorQuery()

```ts
function parseCursorQuery(rawQuery: unknown): ParsedCursorQuery;
```

解析并校验游标查询参数。

## Parameters

### rawQuery

`unknown`

Fastify 解析后的查询对象。

## Returns

[`ParsedCursorQuery`](../interfaces/ParsedCursorQuery.md)

规范化查询参数。

## Throws

HttpError 参数非法时返回 422 `VALIDATION_FAILED`。
