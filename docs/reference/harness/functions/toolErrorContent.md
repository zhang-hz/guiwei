# Function: toolErrorContent()

```ts
function toolErrorContent(error: ToolExecutionError): string;
```

把工具错误序列化为模型可读内容；供 RunEngine 构造 tool 消息。

## Parameters

### error

[`ToolExecutionError`](../interfaces/ToolExecutionError.md)

结构化工具错误。

## Returns

`string`

JSON 文本；只含 code/message/retryable/details。
