# Function: createFetchTransport()

```ts
function createFetchTransport(fetchImpl: FetchLike): HttpTransport;
```

用 fetch 兼容函数构造传输层。

## Parameters

### fetchImpl

[`FetchLike`](../type-aliases/FetchLike.md)

fetch 函数（生产为全局 `fetch`；测试可为受控实现）。

## Returns

[`HttpTransport`](../type-aliases/HttpTransport.md)

传输函数；响应头统一小写键。
