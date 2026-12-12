# Function: charLimitForRank()

```ts
function charLimitForRank(rank: number, policy: ToolResultPrunePolicy): number;
```

按名次计算某条工具结果的字符上限。

## Parameters

### rank

`number`

距最近一条工具结果的名次：0 为最近。

### policy

[`ToolResultPrunePolicy`](../interfaces/ToolResultPrunePolicy.md)

剪枝策略。

## Returns

`number`

该名次工具结果的字符上限。
