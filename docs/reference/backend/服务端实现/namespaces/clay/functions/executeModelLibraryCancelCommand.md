# Function: executeModelLibraryCancelCommand()

```ts
function executeModelLibraryCancelCommand(
   deps: ClayGenerationJobDeps, 
   context: JobHandlerContext, 
   payload: ClayRunCommandJobPayload
): Promise<JobHandlerResult>;
```

取消命令：把模型库取消请求收敛到执行侧（等待/排队直接取消清理，运行中登记任务取消请求）。

## Parameters

### deps

[`ClayGenerationJobDeps`](../interfaces/ClayGenerationJobDeps.md)

生成依赖。

### context

[`JobHandlerContext`](../../../../interfaces/JobHandlerContext.md)

Worker 任务上下文。

### payload

[`ClayRunCommandJobPayload`](../interfaces/ClayRunCommandJobPayload.md)

取消命令载荷（`command='cancel'`）。

## Returns

`Promise`\<[`JobHandlerResult`](../../../../interfaces/JobHandlerResult.md)\>

任务结果。

## Remarks

模型库生成不写旧 `model_workspaces`；只有等待态发起继续/重试检查后才会存在内容链恢复用的
临时桥接行（`model_id=NULL`），此处与其他终态清理路径一样做幂等回收，不会写旧 `clay_models` 关联。

## Throws

[JobExecutionError](../../../../classes/JobExecutionError.md) 缺少模型库端口或执行绑定异常时抛出。
