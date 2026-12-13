# Function: trashPurgeAt()

```ts
function trashPurgeAt(deletedAt: Date, retentionDays?: number): Date;
```

计算物品的回收站到期时刻（用于 DTO 展示剩余天数）。

## Parameters

### deletedAt

`Date`

软删时刻。

### retentionDays?

`number` = `TRASH_RETENTION_DAYS`

保留期（天，默认 [TRASH\_RETENTION\_DAYS](../variables/TRASH_RETENTION_DAYS.md)）。

## Returns

`Date`

到期时刻。
