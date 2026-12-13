# Function: currentSession()

```ts
function currentSession(context: RouteContext): AuthenticatedSession;
```

当前会话（路由已按 auth 标签保证非空）。

## Parameters

### context

[`RouteContext`](../../../plugins/validation/interfaces/RouteContext.md)

## Returns

`AuthenticatedSession`
