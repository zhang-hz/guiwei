# Function: selectCancelRequestedAt()

```ts
function selectCancelRequestedAt(tx: SqlExecutor, jobId: string): Promise<Date | null>;
```

读取取消请求时间（Worker 检查点使用）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### jobId

`string`

任务 ID。

## Returns

`Promise`\<`Date` \| `null`\>

取消请求时间；未请求时为 null。
