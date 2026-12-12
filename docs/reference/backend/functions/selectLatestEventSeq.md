# Function: selectLatestEventSeq()

```ts
function selectLatestEventSeq(executor: SqlExecutor, jobId: string): Promise<number>;
```

查询某任务最近一次事件序号。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务或连接执行器。

### jobId

`string`

任务 ID。

## Returns

`Promise`\<`number`\>

最大 seq；无事件时为 0。
