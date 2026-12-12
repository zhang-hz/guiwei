# Function: sessionExpiresAt()

```ts
function sessionExpiresAt(
   now: Date, 
   ttlDays: number, 
   absoluteDays?: number, 
   createdAt?: Date
): Date;
```

会话过期时间。

## Parameters

### now

`Date`

续期时刻（创建会话时等于创建时间）。

### ttlDays

`number`

闲置/滑动有效期（天）。

### absoluteDays?

`number`

绝对有效期（天）；提供时与 `createdAt + absoluteDays` 取较早者。

### createdAt?

`Date` = `now`

会话创建时间；省略时等于 `now`（仅用于纯滑动场景）。

## Returns

`Date`

下次过期时间；绝对上限当前已过时不晚于绝对上限。
