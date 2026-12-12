# Function: ackCanceledTask()

```ts
function ackCanceledTask(executor: SqlExecutor, input: {
  clientId: string;
  now: Date;
  taskId: string;
}): Promise<void>;
```

客户端确认取消/兜底后清除其任务占用（幂等；不改变任务终态）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### input

#### clientId

`string`

#### now

`Date`

#### taskId

`string`

## Returns

`Promise`\<`void`\>
