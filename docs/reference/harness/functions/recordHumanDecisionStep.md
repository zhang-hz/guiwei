# Function: recordHumanDecisionStep()

```ts
function recordHumanDecisionStep(
   deps: RunEngineDeps, 
   context: RunExecutionContext, 
   decision: HumanGateDecision
): Promise<void>;
```

记录闸门决定步骤（仅生产）；意见全文进入会话，不进入步骤记录。

## Parameters

### deps

[`RunEngineDeps`](../interfaces/RunEngineDeps.md)

### context

[`RunExecutionContext`](../interfaces/RunExecutionContext.md)

### decision

[`HumanGateDecision`](../interfaces/HumanGateDecision.md)

## Returns

`Promise`\<`void`\>
