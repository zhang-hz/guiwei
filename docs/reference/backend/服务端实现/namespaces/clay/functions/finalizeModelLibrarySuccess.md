# Function: finalizeModelLibrarySuccess()

```ts
function finalizeModelLibrarySuccess(
   deps: ClayGenerationJobDeps, 
   context: JobHandlerContext, 
   run: RunRow, 
   binding: ModelLibraryRunBinding, 
   success: ClayAuthoringSuccess, 
   frozen: ClayGenerationFrozenRequest
): Promise<JobHandlerResult>;
```

成功收尾：登记候选 revision、回调模型库并把执行侧 Run 收束为 done。

## Parameters

### deps

[`ClayGenerationJobDeps`](../interfaces/ClayGenerationJobDeps.md)

生成依赖（必须注入 `modelLibrary` 集成）。

### context

[`JobHandlerContext`](../../../../interfaces/JobHandlerContext.md)

Worker 任务上下文。

### run

[`RunRow`](../../../../interfaces/RunRow.md)

执行侧生产 Run。

### binding

[`ModelLibraryRunBinding`](../interfaces/ModelLibraryRunBinding.md)

模型库 Run 绑定。

### success

[`ClayAuthoringSuccess`](../interfaces/ClayAuthoringSuccess.md)

authoring 成功结果。

### frozen

[`ClayGenerationFrozenRequest`](../interfaces/ClayGenerationFrozenRequest.md)

## Returns

`Promise`\<[`JobHandlerResult`](../../../../interfaces/JobHandlerResult.md)\>

任务结果（`waitingHuman=false`）。

## Throws

[JobExecutionError](../../../../classes/JobExecutionError.md) 资产缺失/摘要不一致/模型库回调失败时抛出（不可重试）。
