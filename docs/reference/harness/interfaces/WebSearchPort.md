# Interface: WebSearchPort

搜索端口（可注入 Mock/HTTP/Provider 原生搜索实现）。

## Methods

### search()

```ts
search(query: string, options?: WebSearchOptions): Promise<WebSearchResult>;
```

执行一次联网搜索。

#### Parameters

##### query

`string`

查询词（1–200 字符）。

##### options?

[`WebSearchOptions`](WebSearchOptions.md)

条数与取消信号。

#### Returns

`Promise`\<[`WebSearchResult`](WebSearchResult.md)\>

摘要与来源引用。

#### Throws

[WebSearchUnavailableError](../classes/WebSearchUnavailableError.md) 未配置/网络失败等（由工具执行器降级为跳过结果）。
