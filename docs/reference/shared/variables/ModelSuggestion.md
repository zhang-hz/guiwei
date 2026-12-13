# Variable: ModelSuggestion

```ts
const ModelSuggestion: ZodObject<{
  confidence: ZodNumber;
  modelId: ZodString;
  modelName: ZodString;
  reason: ZodString;
  revisionDigest: ZodString;
  scope: ZodEnum<{
     family: "family";
     system: "system";
  }>;
}, $strict>;
```

模型建议：服务端把 AI 输出的短码映射回当前发布模型后的结果。

## Remarks

只由服务端填写 `modelId`/`modelName`/`revisionDigest`；AI 不能直接指定这些字段。
