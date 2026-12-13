# Function: markJobFailed()

```ts
function markJobFailed(
   tx: SqlExecutor, 
   jobId: string, 
   error: JobErrorInfo, 
   retryAt: Date | undefined
): Promise<
  | {
  outcome: "retried" | "dead";
  row: JobRow;
}
| null>;
```

任务失败结算：可重试且未达上限则回 queued（退避），否则进入 dead。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### jobId

`string`

任务 ID。

### error

[`JobErrorInfo`](../interfaces/JobErrorInfo.md)

结构化错误。

### retryAt

`Date` \| `undefined`

下次执行时间；仅可重试时使用。

## Returns

`Promise`\<
  \| \{
  `outcome`: `"retried"` \| `"dead"`;
  `row`: [`JobRow`](../interfaces/JobRow.md);
\}
  \| `null`\>

结算结果与任务行。
