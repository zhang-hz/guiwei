# Type Alias: ToolErrorCode

```ts
type ToolErrorCode = 
  | "invalid_arguments"
  | "output_invalid"
  | "render_failed"
  | "timeout"
  | "tool_error"
  | "canceled";
```

工具执行失败分类；`retryable` 决定 Harness 是否按 Profile 重试。
