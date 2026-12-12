# Function: recoverRunningJobs()

```ts
function recoverRunningJobs(tx: SqlExecutor): Promise<{
  count: number;
  jobIds: string[];
}>;
```

启动恢复：把上次异常退出遗留的 running 任务放回 queued（单 Worker 无租约）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

## Returns

`Promise`\<\{
  `count`: `number`;
  `jobIds`: `string`[];
\}\>

被恢复的任务数量与对应任务 ID。
