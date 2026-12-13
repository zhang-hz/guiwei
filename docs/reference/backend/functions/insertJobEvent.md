# Function: insertJobEvent()

```ts
function insertJobEvent(
   tx: SqlExecutor, 
   jobId: string, 
   event: JobEventName, 
   data: Readonly<Record<string, unknown>>
): Promise<number>;
```

追加一条任务事件并返回自增 seq。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### jobId

`string`

任务 ID。

### event

[`JobEventName`](../type-aliases/JobEventName.md)

事件名。

### data

`Readonly`\<`Record`\<`string`, `unknown`\>\>

SSE 数据体（progress/done/error 的 data 字段）。

## Returns

`Promise`\<`number`\>

新事件序号。
