# Function: notifyMemberJoined()

```ts
function notifyMemberJoined(executor: SqlExecutor, input: MemberJoinedNotificationInput): Promise<boolean>;
```

新成员加入家庭时写通知。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

调用方事务执行器（与成员创建同事务）。

### input

[`MemberJoinedNotificationInput`](../interfaces/MemberJoinedNotificationInput.md)

家庭/成员/角色。

## Returns

`Promise`\<`boolean`\>

是否新写入。
