# Function: notifyOwnershipTransferred()

```ts
function notifyOwnershipTransferred(executor: SqlExecutor, input: OwnershipTransferredNotificationInput): Promise<boolean>;
```

家庭所有权转移成功时写通知。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

调用方事务执行器（与所有权更新同事务）。

### input

[`OwnershipTransferredNotificationInput`](../interfaces/OwnershipTransferredNotificationInput.md)

家庭/新 owner 成员。

## Returns

`Promise`\<`boolean`\>

是否新写入。

## Remarks

转移失败的事务整体回滚，不产生通知（失败由调用方错误响应展示）。
