# Variable: ModelSuggestionReason

```ts
const ModelSuggestionReason: ZodEnum<{
  invalid_model: "invalid_model";
  low_confidence: "low_confidence";
  no_candidate: "no_candidate";
  tool_not_used: "tool_not_used";
}>;
```

模型建议空结果的稳定原因码（不是错误码；只在 `suggestion=null` 时出现）。
