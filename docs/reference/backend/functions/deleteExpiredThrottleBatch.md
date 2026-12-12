# Function: deleteExpiredThrottleBatch()

```ts
function deleteExpiredThrottleBatch(
   db: Queryable, 
   now: Date, 
   limit?: number
): Promise<number>;
```

分批清理窗口已过期的计数行（`ops.cleanup` 的 `auth-throttle` 目标使用）。

用途：单次只删除一批，避免攻击期间大量过期行造成长事务；调用方循环直到不足一批或达到
批次上限。只按 `window_expires_at <= now` 条件删除，锁定中的行（窗口未过期）保留，
不改变任何进行中的限流/锁定语义。

## Parameters

### db

`Queryable`

SQL 执行器（系统短事务）。

### now

`Date`

当前时间；窗口终点早于等于该时间的行被删除。

### limit?

`number` = `500`

单批上限（正整数，默认 500）。

## Returns

`Promise`\<`number`\>

实际删除行数（0 表示已无过期行）。
