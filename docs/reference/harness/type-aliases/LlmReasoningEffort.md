# Type Alias: LlmReasoningEffort

```ts
type LlmReasoningEffort = "low" | "high" | "max";
```

思考强度档位；对应 OpenAI 兼容协议的 `reasoning_effort`。

## Remarks

由请求契约表达，实际是否发送由 Provider 能力声明决定；调用版本用 `e=<档位>` 记录。
