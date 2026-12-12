# Function: runWithRequestContext()

```ts
function runWithRequestContext<T>(context: RequestContext, work: () => T): T;
```

在给定上下文内执行同步/异步工作，并返回其返回值。

## Type Parameters

### T

`T`

工作函数返回值。

## Parameters

### context

[`RequestContext`](../interfaces/RequestContext.md)

上下文字段（不得包含用户内容）。

### work

() => `T`

工作函数。

## Returns

`T`

工作函数结果；异步工作在其 Promise 结算前保持上下文。
