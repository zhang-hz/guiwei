# Function: planClayConfirmation()

```ts
function planClayConfirmation(request: ClayConfirmationRequest): ClayConfirmationPlan;
```

生成确认绑定计划（只校验，不写库、不发布）。

## Parameters

### request

[`ClayConfirmationRequest`](../interfaces/ClayConfirmationRequest.md)

确认请求。

## Returns

[`ClayConfirmationPlan`](../interfaces/ClayConfirmationPlan.md)

确认计划。

## Throws

[ClayAuthoringError](../classes/ClayAuthoringError.md) 证据不可用/未通过/revision 缺失/身份不一致时抛出。
