# Function: evaluateClayModel()

```ts
function evaluateClayModel(deps: ClayEvaluationPortDeps, request: ClayEvaluationRequest): Promise<ClayEvaluationResult>;
```

执行一次九维评价。

## Parameters

### deps

[`ClayEvaluationPortDeps`](../interfaces/ClayEvaluationPortDeps.md)

网关/图片加载/作用域/时间。

### request

`ClayEvaluationRequest`

目标快照、五视图身份、测量与规则。

## Returns

`Promise`\<`ClayEvaluationResult`\>

通过/不通过/不可用；不可用保留工作内容。
