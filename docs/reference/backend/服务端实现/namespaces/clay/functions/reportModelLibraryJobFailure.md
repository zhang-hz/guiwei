# Function: reportModelLibraryJobFailure()

```ts
function reportModelLibraryJobFailure(
   deps: ClayGenerationJobDeps, 
   context: JobHandlerContext, 
   error: unknown
): Promise<void>;
```

任务异常上报：把执行侧异常/取消信号同步为模型库 Run 终态（handler catch 调用，不抛错）。

## Parameters

### deps

[`ClayGenerationJobDeps`](../interfaces/ClayGenerationJobDeps.md)

生成依赖。

### context

[`JobHandlerContext`](../../../../interfaces/JobHandlerContext.md)

Worker 任务上下文。

### error

`unknown`

handler 捕获的异常。

## Returns

`Promise`\<`void`\>
