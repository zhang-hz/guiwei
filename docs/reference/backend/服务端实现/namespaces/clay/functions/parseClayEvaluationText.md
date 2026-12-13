# Function: parseClayEvaluationText()

```ts
function parseClayEvaluationText(raw: string): ClayEvaluationParseOutcome;
```

解析并校验模型输出（fail closed；非法即评价不可用，不伪造通过）。

## Parameters

### raw

`string`

Provider 返回文本。

## Returns

[`ClayEvaluationParseOutcome`](../type-aliases/ClayEvaluationParseOutcome.md)

合法 details/notes 或结构化失败；score/decision 永远不接受。
