# Function: pruneStaleToolResults()

```ts
function pruneStaleToolResults(messages: readonly LlmMessage[], policy?: ToolResultPrunePolicy): LlmMessage[];
```

对会话消息中的工具结果做陈旧分级剪枝。

## Parameters

### messages

readonly [`LlmMessage`](../interfaces/LlmMessage.md)[]

当前会话消息（按时间顺序，最近在末尾）。

### policy?

[`ToolResultPrunePolicy`](../interfaces/ToolResultPrunePolicy.md) = `DEFAULT_TOOL_RESULT_PRUNE_POLICY`

剪枝策略；默认 [DEFAULT\_TOOL\_RESULT\_PRUNE\_POLICY](../variables/DEFAULT_TOOL_RESULT_PRUNE_POLICY.md)。

## Returns

[`LlmMessage`](../interfaces/LlmMessage.md)[]

新数组：只替换 `role='tool'` 消息的 content，其余消息原样复用；输入链表不被修改。
