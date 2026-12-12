# Function: failRunningProductionRuns()

```ts
function failRunningProductionRuns(tx: SqlExecutor): Promise<RunRow[]>;
```

启动恢复：把上次异常退出遗留的 running 生产 Run 置 failed（WORKER_RESTART）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

## Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md)[]\>

被置失败的 Run 行。

## Remarks

终态与检查点清理在**同一条 UPDATE** 内完成（G-02：只改状态会留下
checkpoint 直到 90 天保留期）；返回行用于调用方在同一事务内继续清理工作区等域内容。
