# Function: failModelLibraryJob()

```ts
function failModelLibraryJob(
   deps: ClayGenerationJobDeps, 
   context: JobHandlerContext, 
   run: RunRow, 
   binding: ModelLibraryRunBinding, 
   options: FailClayJobOptions
): Promise<never>;
```

失败/取消收尾：先回调模型库 `failRun`，再收敛执行侧 Run 并抛出任务错误。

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

### binding

[`ModelLibraryRunBinding`](../interfaces/ModelLibraryRunBinding.md)

模型库 Run 绑定。

### options

`FailClayJobOptions`

失败/取消摘要（与 failClayJob 一致）。

## Returns

`Promise`\<`never`\>

不返回（抛 `JobExecutionError`）。
