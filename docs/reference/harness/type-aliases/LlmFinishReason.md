# Type Alias: LlmFinishReason

```ts
type LlmFinishReason = "stop" | "tool_calls" | "length" | "content_filter";
```

模型结束原因；`stop` 为正常完成，`tool_calls` 表示需要继续执行工具。
