# Interface: HttpWebSearchPortOptions

HTTP 搜索端口选项。

## Properties

### apiKey?

```ts
readonly apiKey?: string;
```

可选 Bearer 密钥（只从部署配置读取，不落仓库/日志）。

***

### endpoint

```ts
readonly endpoint: string;
```

搜索服务端点（POST，JSON `{query, limit}`；响应 `{summary, results:[{title,url,snippet}]}`）。

***

### fetchImpl?

```ts
readonly fetchImpl?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
```

fetch 实现（测试注入；默认全局 fetch）。

#### Parameters

##### input

`string` \| `URL` \| `Request`

##### init?

`RequestInit`

#### Returns

`Promise`\<`Response`\>

***

### timeoutMs?

```ts
readonly timeoutMs?: number;
```

单次超时毫秒（默认 8000；超时视为不可用）。
