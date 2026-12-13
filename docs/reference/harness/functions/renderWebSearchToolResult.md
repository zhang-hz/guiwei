# Function: renderWebSearchToolResult()

```ts
function renderWebSearchToolResult(output: WebSearchToolOutput): string;
```

渲染工具结果供模型上下文使用（摘要 + 来源列表；有界长度）。

## Parameters

### output

[`WebSearchToolOutput`](../interfaces/WebSearchToolOutput.md)

工具输出。

## Returns

`string`

纯文本（≤4,500 字符）。
