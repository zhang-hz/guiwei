# Function: executeClayGenerateJob()

```ts
function executeClayGenerateJob(deps: ClayGenerationJobDeps, context: JobHandlerContext): Promise<JobHandlerResult>;
```

执行 `clay.generate` 任务（Worker handler 调用）。

## Parameters

### deps

[`ClayGenerationJobDeps`](../interfaces/ClayGenerationJobDeps.md)

端口与 Run 服务（必须注入模型库生成端口）。

### context

[`JobHandlerContext`](../../../../interfaces/JobHandlerContext.md)

Worker 任务上下文（job/signal/progress/事务）。

## Returns

`Promise`\<[`JobHandlerResult`](../../../../interfaces/JobHandlerResult.md)\>

job 结果（等待预览确认时 `waitingHuman=true`）或抛 `JobExecutionError`。

## Throws

[JobExecutionError](../../../../classes/JobExecutionError.md) 缺少模型库绑定/端口、载荷或 Run 状态非法时抛出。
