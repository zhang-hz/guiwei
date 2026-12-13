# Function: selectJobEvents()

```ts
function selectJobEvents(
   executor: SqlExecutor, 
   jobId: string, 
   afterSeq: number, 
   limit?: number
): Promise<JobEventRow[]>;
```

读取任务事件（按 seq 升序）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务/连接执行器。

### jobId

`string`

任务 ID。

### afterSeq

`number`

只返回 seq 大于该值的事件（SSE `Last-Event-ID` 续传）。

### limit?

`number` = `100`

单批上限。

## Returns

`Promise`\<[`JobEventRow`](../interfaces/JobEventRow.md)[]\>

事件列表。
