# Function: buildModelSuggestionSystemPrompt()

```ts
function buildModelSuggestionSystemPrompt(indexText: string): string;
```

构造模型建议的系统提示：请求内全量索引 + 工具说明 + 最终输出契约。

## Parameters

### indexText

`string`

索引行（`M001 名称`，每行一个模型）。

## Returns

`string`

系统提示；包含全量索引与 `item.model.find` 使用约束。
