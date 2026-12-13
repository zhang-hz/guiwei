# Function: getRequestContext()

```ts
function getRequestContext(): RequestContext | undefined;
```

读取当前异步上下文的关联字段。

## Returns

[`RequestContext`](../interfaces/RequestContext.md) \| `undefined`

上下文副本；不在上下文内时返回 undefined。
