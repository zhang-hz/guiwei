# Function: deleteExpiredThrottle()

```ts
function deleteExpiredThrottle(db: Queryable, now: Date): Promise<number>;
```

清理窗口已过期的计数行（避免长期累积）。

## Parameters

### db

`Queryable`

SQL 执行器（系统事务或维护任务）。

### now

`Date`

当前时间；窗口终点早于等于当前时间的行被删除。

## Returns

`Promise`\<`number`\>

删除行数。
