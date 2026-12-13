# Function: executeWebSearch()

```ts
function executeWebSearch(port: WebSearchPort, input: unknown): Promise<WebSearchToolOutput>;
```

执行 `web.search` 工具（失败跳过不阻塞）。

## Parameters

### port

[`WebSearchPort`](../interfaces/WebSearchPort.md)

搜索端口。

### input

`unknown`

工具输入（`{query, limit?}`）。

## Returns

`Promise`\<[`WebSearchToolOutput`](../interfaces/WebSearchToolOutput.md)\>

规范化结果；不可用/网络失败/参数非法时返回 `degraded=true` 空结果。
