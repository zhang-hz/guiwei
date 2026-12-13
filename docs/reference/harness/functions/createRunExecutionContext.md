# Function: createRunExecutionContext()

```ts
function createRunExecutionContext(deps: RunEngineDeps, init: ExecutionInit): RunExecutionContext;
```

构造执行上下文。

## Parameters

### deps

[`RunEngineDeps`](../interfaces/RunEngineDeps.md)

Harness 依赖。

### init

[`ExecutionInit`](../interfaces/ExecutionInit.md)

初始化参数（含恢复状态）。

## Returns

[`RunExecutionContext`](../interfaces/RunExecutionContext.md)

新的执行上下文。
