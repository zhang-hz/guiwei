# Function: jobFamilyScopeInvalid()

```ts
function jobFamilyScopeInvalid(reason: string): JobExecutionError;
```

系统家庭作用域入口被家庭任务误用（权限边界拒绝）。

## Parameters

### reason

`string`

## Returns

[`JobExecutionError`](../classes/JobExecutionError.md)

不可重试的 handler 失败（家庭任务必须使用 `withFamilyTransaction`）。
