# Function: settleRuntimeRun()

```ts
function settleRuntimeRun(
   deps: RunEngineDeps, 
   context: RunExecutionContext, 
   outcome: LoopOutcome
): Promise<RuntimeRunResult>;
```

落运行时 Run 摘要并返回结果。

## Parameters

### deps

[`RunEngineDeps`](../interfaces/RunEngineDeps.md)

### context

[`RunExecutionContext`](../interfaces/RunExecutionContext.md)

### outcome

[`LoopOutcome`](../type-aliases/LoopOutcome.md)

## Returns

`Promise`\<[`RuntimeRunResult`](../interfaces/RuntimeRunResult.md)\>
