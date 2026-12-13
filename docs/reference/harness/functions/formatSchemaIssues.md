# Function: formatSchemaIssues()

```ts
function formatSchemaIssues(issues: readonly JsonSchemaIssue[], limit?: number): string;
```

把校验问题格式化为模型可读的短摘要。

## Parameters

### issues

readonly [`JsonSchemaIssue`](../interfaces/JsonSchemaIssue.md)[]

校验问题列表。

### limit?

`number` = `5`

最多输出的条数；默认 5 条，避免错误摘要挤占上下文。

## Returns

`string`

每条形如 `$.name: 缺少必填属性` 的中文摘要，多余条目以「另有 N 处」结尾。
