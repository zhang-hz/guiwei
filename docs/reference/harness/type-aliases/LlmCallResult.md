# Type Alias: LlmCallResult

```ts
type LlmCallResult = 
  | LlmCallSuccess
  | LlmCallFailure;
```

网关调用结果；失败用返回值表达，不抛异常（取消与 Provider 故障都属于预期分支）。
