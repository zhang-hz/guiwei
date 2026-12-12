# Function: evaluateJobRetry()

```ts
function evaluateJobRetry(input: JobRetryPolicyInput): JobRetryPolicyResult;
```

判定管理台通用任务重试是否允许。

## Parameters

### input

[`JobRetryPolicyInput`](../interfaces/JobRetryPolicyInput.md)

任务类型/状态与关联 Run 状态。

## Returns

[`JobRetryPolicyResult`](../interfaces/JobRetryPolicyResult.md)

判定结果；`allowed=false` 时带原因码。
