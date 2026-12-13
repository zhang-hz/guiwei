# Function: claimNextJob()

```ts
function claimNextJob(tx: SqlExecutor): Promise<JobRow | null>;
```

领取下一个可执行任务（`FOR UPDATE SKIP LOCKED`）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

系统作用域事务。

## Returns

`Promise`\<[`JobRow`](../interfaces/JobRow.md) \| `null`\>

领取到的任务行；无任务时 null。

## Remarks

同一事务内完成：任务置 running、attempts+1、stage=starting；关联生产 Run 由 queued
置 running；追加 `progress` 事件（stage=starting）。这是 §7.2 的领取 SQL 实现。
