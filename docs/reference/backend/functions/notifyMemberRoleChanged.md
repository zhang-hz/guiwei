# Function: notifyMemberRoleChanged()

```ts
function notifyMemberRoleChanged(executor: SqlExecutor, input: MemberRoleChangedNotificationInput): Promise<boolean>;
```

成员角色变更时写通知。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

调用方事务执行器（与角色更新同事务）。

### input

[`MemberRoleChangedNotificationInput`](../interfaces/MemberRoleChangedNotificationInput.md)

家庭/成员/角色迁移。

## Returns

`Promise`\<`boolean`\>

是否新写入。
