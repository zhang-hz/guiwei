# Function: handleModelLibraryWaiting()

```ts
function handleModelLibraryWaiting(
   deps: ClayGenerationJobDeps, 
   context: JobHandlerContext, 
   run: RunRow, 
   result: ClayAuthoringWaiting
): Promise<JobHandlerResult>;
```

等待态收尾：评价阻断/检查未完成时保留执行工作区，仅结束本次任务（模型库 Run 保持 running）。

## Parameters

### deps

[`ClayGenerationJobDeps`](../interfaces/ClayGenerationJobDeps.md)

生成依赖。

### context

[`JobHandlerContext`](../../../../interfaces/JobHandlerContext.md)

Worker 任务上下文。

### run

[`RunRow`](../../../../interfaces/RunRow.md)

执行侧生产 Run。

### result

[`ClayAuthoringWaiting`](../interfaces/ClayAuthoringWaiting.md)

authoring 等待结果。

## Returns

`Promise`\<[`JobHandlerResult`](../../../../interfaces/JobHandlerResult.md)\>

任务结果（`waitingHuman=true`）。
