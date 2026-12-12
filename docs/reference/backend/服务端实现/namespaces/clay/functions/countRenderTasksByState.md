# Function: countRenderTasksByState()

```ts
function countRenderTasksByState(executor: SqlExecutor, familyId: string): Promise<Readonly<Record<string, number>>>;
```

统计任务（管理/指标用）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### familyId

`string`

## Returns

`Promise`\<`Readonly`\<`Record`\<`string`, `number`\>\>\>
