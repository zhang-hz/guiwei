# Function: insertJob()

```ts
function insertJob(tx: SqlExecutor, input: EnqueueJobInput): Promise<JobRow>;
```

入队任务（幂等）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

系统作用域事务。

### input

[`EnqueueJobInput`](../interfaces/EnqueueJobInput.md)

入队参数。

## Returns

`Promise`\<[`JobRow`](../interfaces/JobRow.md)\>

新建或已存在的活跃任务行。

## Remarks

幂等语义：
- 家庭任务依赖部分唯一索引 `uq_jobs_idem_active(family_id, idempotency_key)` 保证活跃任务不重复；
- 系统任务（`family_id IS NULL`）的唯一索引对 NULL 家庭不生效，因此先用事务级 advisory lock
  串行化同一幂等键，再查询活跃任务，避免 Worker 定时器重复入队。
