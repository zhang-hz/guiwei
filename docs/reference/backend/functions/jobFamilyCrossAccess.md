# Function: jobFamilyCrossAccess()

```ts
function jobFamilyCrossAccess(): JobExecutionError;
```

跨家庭事务写被拒绝（handler 请求的 familyId 与任务所属家庭不一致）。

## Returns

[`JobExecutionError`](../classes/JobExecutionError.md)

不可重试的 handler 失败（禁止跨家庭写）。
