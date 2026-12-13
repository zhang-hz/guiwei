# Function: settleProductionRun()

```ts
function settleProductionRun(
   deps: RunEngineDeps, 
   context: RunExecutionContext, 
   outcome: LoopOutcome
): Promise<ProductionRunResult>;
```

落生产 Run 状态、闸门步骤与检查点，并返回结果。

## Parameters

### deps

[`RunEngineDeps`](../interfaces/RunEngineDeps.md)

### context

[`RunExecutionContext`](../interfaces/RunExecutionContext.md)

### outcome

[`LoopOutcome`](../type-aliases/LoopOutcome.md)

## Returns

`Promise`\<[`ProductionRunResult`](../interfaces/ProductionRunResult.md)\>
