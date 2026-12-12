# Function: insertRenderTask()

```ts
function insertRenderTask(executor: SqlExecutor, input: InsertTaskInput): Promise<ClayRenderTaskRow | null>;
```

插入任务（同家庭+revision+用途活跃任务唯一；冲突返回 null 由调用方读既有行）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

### input

[`InsertTaskInput`](../interfaces/InsertTaskInput.md)

任务字段。

## Returns

`Promise`\<[`ClayRenderTaskRow`](../interfaces/ClayRenderTaskRow.md) \| `null`\>

新行或 null（活跃任务已存在）。
