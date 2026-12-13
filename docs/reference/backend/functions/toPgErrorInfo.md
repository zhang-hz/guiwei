# Function: toPgErrorInfo()

```ts
function toPgErrorInfo(error: unknown): PgErrorInfo;
```

读取错误对象的 SQLSTATE 与消息。

## Parameters

### error

`unknown`

任意抛出的值（不假设一定是 Error）。

## Returns

[`PgErrorInfo`](../interfaces/PgErrorInfo.md)

归类所需的字段；非 PG 错误返回 `code: undefined`。
