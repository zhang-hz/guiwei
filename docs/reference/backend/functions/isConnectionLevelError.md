# Function: isConnectionLevelError()

```ts
function isConnectionLevelError(error: unknown): boolean;
```

判断错误是否表明连接已不可用。

## Parameters

### error

`unknown`

## Returns

`boolean`

## Remarks

供 service 在捕获错误后决定是否继续使用同一事务；连接级错误（SQLSTATE `08` 系列）应直接回滚。
