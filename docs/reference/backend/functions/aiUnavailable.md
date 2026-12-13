# Function: aiUnavailable()

```ts
function aiUnavailable(detail?: string): AiDomainError;
```

AI 能力不可用（503）。

## Parameters

### detail?

`string` = `'AI 能力暂不可用'`

缺失能力/失败阶段的可读说明（不含密钥与上游正文）。

## Returns

[`AiDomainError`](../classes/AiDomainError.md)

503 `AI_UNAVAILABLE`。
