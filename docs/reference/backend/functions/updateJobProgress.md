# Function: updateJobProgress()

```ts
function updateJobProgress(
   tx: SqlExecutor, 
   jobId: string, 
   stage: string, 
   progress: number | null
): Promise<number | null>;
```

更新任务进度字段。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### jobId

`string`

任务 ID。

### stage

`string`

展示阶段。

### progress

`number` \| `null`

进度（0–100）；null 表示不修改。

## Returns

`Promise`\<`number` \| `null`\>
