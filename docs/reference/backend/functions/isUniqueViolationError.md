# Function: isUniqueViolationError()

```ts
function isUniqueViolationError(error: unknown): boolean;
```

判断是否为唯一约束冲突。

## Parameters

### error

`unknown`

## Returns

`boolean`

## Remarks

SQLSTATE `23505`；服务端用于把并发创建映射为 409 CONFLICT 或幂等重放。
