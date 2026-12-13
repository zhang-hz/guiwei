# Function: serializeToolErrorForModel()

```ts
function serializeToolErrorForModel(error: ToolExecutionError): string;
```

把工具错误序列化为模型可见的 JSON 文本。

## Parameters

### error

[`ToolExecutionError`](../interfaces/ToolExecutionError.md)

结构化工具错误。

## Returns

`string`

形如 `{"error":{"code":"timeout","message":"…","retryable":true}}` 的稳定 JSON；
模型据此修正参数或放弃该工具，不暴露堆栈与 Provider 原文。
