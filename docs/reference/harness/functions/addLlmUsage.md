# Function: addLlmUsage()

```ts
function addLlmUsage(left: LlmUsage, right: LlmUsage): LlmUsage;
```

累加两次用量。

## Parameters

### left

[`LlmUsage`](../interfaces/LlmUsage.md)

已有用量。

### right

[`LlmUsage`](../interfaces/LlmUsage.md)

新增用量。

## Returns

[`LlmUsage`](../interfaces/LlmUsage.md)

新的冻结用量对象，各字段为两者之和。
