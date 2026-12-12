# Function: selectActiveJobByIdempotencyKey()

```ts
function selectActiveJobByIdempotencyKey(
   executor: SqlExecutor, 
   familyId: string | null, 
   idempotencyKey: string
): Promise<JobRow | null>;
```

查询幂等键对应的活跃任务（queued/running）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务或连接执行器。

### familyId

`string` \| `null`

家庭 ID；系统任务为 null。

### idempotencyKey

`string`

幂等键。

## Returns

`Promise`\<[`JobRow`](../interfaces/JobRow.md) \| `null`\>

任务行；不存在时 null。
