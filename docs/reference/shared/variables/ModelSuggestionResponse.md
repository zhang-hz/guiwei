# Variable: ModelSuggestionResponse

```ts
const ModelSuggestionResponse: ZodObject<{
  reason: ZodNullable<ZodEnum<{
     invalid_model: "invalid_model";
     low_confidence: "low_confidence";
     no_candidate: "no_candidate";
     tool_not_used: "tool_not_used";
  }>>;
  suggestion: ZodNullable<ZodObject<{
     confidence: ZodNumber;
     modelId: ZodString;
     modelName: ZodString;
     reason: ZodString;
     revisionDigest: ZodString;
     scope: ZodEnum<{
        family: "family";
        system: "system";
     }>;
  }, $strict>>;
}, $strict>;
```

模型建议响应：命中建议或合法空结果。

## Remarks

`suggestion=null` 时 `reason` 必为稳定原因码；请求失败返回 Problem+JSON，不以空建议伪装失败。
