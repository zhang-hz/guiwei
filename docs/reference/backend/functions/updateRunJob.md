# Function: updateRunJob()

```ts
function updateRunJob(
   tx: SqlExecutor, 
   runId: string, 
   jobId: string
): Promise<RunRow | null>;
```

把 Run 关联到新的任务（等待用户后 continue/check 以新 job 恢复同一 Run）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### runId

`string`

Run ID。

### jobId

`string`

新任务 id。

## Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md) \| `null`\>

更新后的 Run 行；不存在时 null。
