# Function: markJobDone()

```ts
function markJobDone(
   tx: SqlExecutor, 
   jobId: string, 
   result: Readonly<Record<string, unknown>> | undefined
): Promise<JobRow | null>;
```

任务完成结算：置 done、进度 100、finished_at，并追加 done 事件。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### jobId

`string`

任务 ID。

### result

`Readonly`\<`Record`\<`string`, `unknown`\>\> \| `undefined`

结果摘要。

## Returns

`Promise`\<[`JobRow`](../interfaces/JobRow.md) \| `null`\>

更新后的任务行；状态不允许时为 null。
