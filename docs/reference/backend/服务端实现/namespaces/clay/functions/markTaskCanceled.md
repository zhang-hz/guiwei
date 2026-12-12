# Function: markTaskCanceled()

```ts
function markTaskCanceled(executor: SqlExecutor, input: {
  clientId: string | null;
  now: Date;
  reason: string;
  taskId: string;
}): Promise<boolean>;
```

客户端在途任务取消（服务端兜底/截止）：任务已取消后客户端提交必须被拒绝。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### input

#### clientId

`string` \| `null`

#### now

`Date`

#### reason

`string`

#### taskId

`string`

## Returns

`Promise`\<`boolean`\>

是否由本次调用完成取消。
