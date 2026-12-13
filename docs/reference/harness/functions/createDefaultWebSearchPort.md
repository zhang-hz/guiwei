# Function: createDefaultWebSearchPort()

```ts
function createDefaultWebSearchPort(env?: Readonly<Record<string, string | undefined>>): WebSearchPort;
```

从部署环境变量创建默认搜索端口。

## Parameters

### env?

`Readonly`\<`Record`\<`string`, `string` \| `undefined`\>\> = `process.env`

环境变量（默认 `process.env`；只读取 `WEB_SEARCH_URL`/`WEB_SEARCH_API_KEY`）。

## Returns

[`WebSearchPort`](../interfaces/WebSearchPort.md)

HTTP 端口；未配置时返回不可用端口（工具降级、不阻塞生成）。
