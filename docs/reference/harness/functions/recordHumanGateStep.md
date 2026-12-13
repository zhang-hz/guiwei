# Function: recordHumanGateStep()

```ts
function recordHumanGateStep(
   deps: RunEngineDeps, 
   context: RunExecutionContext, 
   gate: HumanGateState
): Promise<void>;
```

记录进入人工闸门的步骤（仅生产调用方保证）。

## Parameters

### deps

[`RunEngineDeps`](../interfaces/RunEngineDeps.md)

### context

[`RunExecutionContext`](../interfaces/RunExecutionContext.md)

### gate

[`HumanGateState`](../interfaces/HumanGateState.md)

## Returns

`Promise`\<`void`\>
