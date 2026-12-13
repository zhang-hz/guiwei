# Type Alias: FetchLike

```ts
type FetchLike = (url: string, init: {
  body: string;
  headers: Record<string, string>;
  method: string;
  signal: AbortSignal;
}) => Promise<FetchLikeResponse>;
```

fetch 兼容的最小函数签名；生产由 Host 注入全局 fetch。

## Parameters

### url

`string`

### init

#### body

`string`

#### headers

`Record`\<`string`, `string`\>

#### method

`string`

#### signal

`AbortSignal`

## Returns

`Promise`\<[`FetchLikeResponse`](../interfaces/FetchLikeResponse.md)\>
