# Type Alias: CatalogFetch

```ts
type CatalogFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
```

provider 使用的最小 fetch 形态。

## Parameters

### input

`string` \| `URL` \| `Request`

### init?

`RequestInit`

## Returns

`Promise`\<`Response`\>

## Remarks

与全局 `fetch` 兼容；测试注入本地 fake 实现，不访问外网。
