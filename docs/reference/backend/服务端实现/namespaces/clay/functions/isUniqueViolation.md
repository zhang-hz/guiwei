# Function: isUniqueViolation()

```ts
function isUniqueViolation(error: unknown): boolean;
```

判断是否为唯一键冲突（PostgreSQL 23505）。

## Parameters

### error

`unknown`

任意错误值。

## Returns

`boolean`

唯一冲突返回 true。
