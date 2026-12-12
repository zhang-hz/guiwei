# Function: isStatementTimeoutError()

```ts
function isStatementTimeoutError(error: unknown): boolean;
```

判断是否为语句超时（而非用户/管理员显式取消）。

## Parameters

### error

`unknown`

## Returns

`boolean`

## Remarks

`pg` 在服务端语句超时时返回 SQLSTATE `57014`，消息包含 `statement timeout`；
显式取消（如运维终止查询）也使用 `57014`，但不属于超时语义。
