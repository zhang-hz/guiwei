# Function: enqueueClayRender()

```ts
function enqueueClayRender(
   deps: EnqueueClayRenderDeps, 
   executor: SqlExecutor, 
   input: EnqueueClayRenderInput
): Promise<EnqueueClayRenderResult>;
```

入队 `clay.render` 任务。

## Parameters

### deps

[`EnqueueClayRenderDeps`](../interfaces/EnqueueClayRenderDeps.md)

任务服务与 revision 服务。

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器（家庭用 `Tx`，系统用 `SystemTx`；内部只读 revision/jobs）。

### input

[`EnqueueClayRenderInput`](../interfaces/EnqueueClayRenderInput.md)

模型/revision/家庭/force。

## Returns

`Promise`\<[`EnqueueClayRenderResult`](../interfaces/EnqueueClayRenderResult.md)\>

`{jobId, replayed}`。

## Throws

revision 不存在/不可用（CLAY_REVISION_UNAVAILABLE）、参数非法。
