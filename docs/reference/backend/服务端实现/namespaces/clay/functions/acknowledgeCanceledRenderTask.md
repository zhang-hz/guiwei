# Function: acknowledgeCanceledRenderTask()

```ts
function acknowledgeCanceledRenderTask(
   deps: ClayRenderLeaseDeps, 
   executor: SqlExecutor, 
   input: {
  clientId: string;
  familyId: string;
  sessionId?: string;
  taskId: string;
}
): Promise<boolean>;
```

客户端确认收到取消/兜底：清除任务占用并结束忙碌状态。

## Parameters

### deps

[`ClayRenderLeaseDeps`](../interfaces/ClayRenderLeaseDeps.md)

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

### input

客户端/家庭/任务。

#### clientId

`string`

#### familyId

`string`

#### sessionId?

`string`

#### taskId

`string`

## Returns

`Promise`\<`boolean`\>

是否确认成功（任务不属于该客户端时为 false）。
