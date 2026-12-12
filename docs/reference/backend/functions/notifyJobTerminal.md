# Function: notifyJobTerminal()

```ts
function notifyJobTerminal(executor: SqlExecutor, input: JobTerminalNotificationInput): Promise<boolean>;
```

任务进入终结态（done/dead/canceled）时写通知。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

调用方事务执行器（与任务状态迁移同事务）。

### input

[`JobTerminalNotificationInput`](../interfaces/JobTerminalNotificationInput.md)

家庭/任务/状态。

## Returns

`Promise`\<`boolean`\>

是否新写入（重复投递返回 false）。
