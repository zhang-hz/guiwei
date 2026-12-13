# Function: isAnonymousIdempotencySession()

```ts
function isAnonymousIdempotencySession(session: SessionContext): boolean;
```

判断是否为公开端点的匿名占位会话。

## Parameters

### session

[`SessionContext`](../../../deps/interfaces/SessionContext.md)

幂等作用域会话。

## Returns

`boolean`

匿名占位返回 `true`。
