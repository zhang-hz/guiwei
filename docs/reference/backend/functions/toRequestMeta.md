# Function: toRequestMeta()

```ts
function toRequestMeta(input: {
  ip: string | undefined;
  requestId: string;
  userAgent: string | undefined;
}): RequestMeta;
```

请求元信息到仓储参数的收敛（IP/UA/requestId）。

## Parameters

### input

#### ip

`string` \| `undefined`

#### requestId

`string`

#### userAgent

`string` \| `undefined`

## Returns

[`RequestMeta`](../interfaces/RequestMeta.md)
