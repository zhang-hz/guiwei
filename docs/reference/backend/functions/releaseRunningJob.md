# Function: releaseRunningJob()

```ts
function releaseRunningJob(tx: SqlExecutor, jobId: string): Promise<boolean>;
```

释放正在执行的任务回 queued（优雅停机/超时），attempts 回退 1（不增加尝试次数）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### jobId

`string`

任务 ID。

## Returns

`Promise`\<`boolean`\>

是否释放成功。
