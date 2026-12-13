# Function: jobFamilyScopeUnavailable()

```ts
function jobFamilyScopeUnavailable(reason: string): JobExecutionError;
```

任务家庭作用域不可用（系统任务无家庭、家庭不存在/已删除/无 owner）。

## Parameters

### reason

`string`

## Returns

[`JobExecutionError`](../classes/JobExecutionError.md)

不可重试的 handler 失败（进入死信，避免无作用域写数据）。
