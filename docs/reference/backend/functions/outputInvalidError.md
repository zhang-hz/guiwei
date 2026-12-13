# Function: outputInvalidError()

```ts
function outputInvalidError(stage: "json" | "schema" | "empty-answer"): AiDomainError;
```

结构化输出非法 → 503。

## Parameters

### stage

`"json"` \| `"schema"` \| `"empty-answer"`

`json` 解析失败、`schema` 结构不符合契约、`empty-answer` 模型未生成有效答案。

## Returns

[`AiDomainError`](../classes/AiDomainError.md)

503 `AI_UNAVAILABLE`。
