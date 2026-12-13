# Function: cancelRenderTaskForFallback()

```ts
function cancelRenderTaskForFallback(
   deps: ClayRenderLeaseDeps, 
   executor: SqlExecutor, 
   input: {
  reason: string;
  taskId: string;
}
): Promise<boolean>;
```

服务端兜底前取消/结算客户端任务（worker 等待超时或生成链路放弃时调用）。

幂等：任务已是终态时返回当前状态；不清除 claimed_by，客户端心跳会收到取消名单，
提交将被拒绝为 `CLAY_RENDER_TASK_CANCELED`，由客户端确认取消后释放占用。

## Parameters

### deps

[`ClayRenderLeaseDeps`](../interfaces/ClayRenderLeaseDeps.md)

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

### input

任务与兜底原因。

#### reason

`string`

#### taskId

`string`

## Returns

`Promise`\<`boolean`\>

任务是否已进入 server_fallback/canceled 终态。
