# Function: notifyMemberLeft()

```ts
function notifyMemberLeft(executor: SqlExecutor, input: MemberLeftNotificationInput): Promise<boolean>;
```

成员退出家庭时写入家庭通知（给 owner/admin 的 system 通知，幂等去重）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

调用方事务执行器（与成员删除同事务）。

### input

[`MemberLeftNotificationInput`](../interfaces/MemberLeftNotificationInput.md)

家庭与退出成员。

## Returns

`Promise`\<`boolean`\>

是否新写入。
